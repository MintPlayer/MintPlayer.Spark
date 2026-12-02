using System.Buffers;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using Raven.Client.Documents;
using Raven.Client.Documents.Commands.Batches;
using Raven.Client.Documents.Linq;
using Raven.Client.Documents.Session;
using Raven.Client.Exceptions;
using Sparrow.Json.Parsing;

namespace Mercator.Services;

public sealed record CreateDrawingRequest(string? Name, string? Crs, string? VerticalDatum, [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework);
public sealed record UpdateDrawingRequest(string? Name, string? Crs, string? VerticalDatum, [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework);

/// <summary>
/// One change to a drawing's content (D12, D13, D32): <c>upsert</c> or <c>delete</c> a record by its
/// <see cref="Handle"/>, or <c>head</c>, the records' head as <see cref="Value"/>.
/// </summary>
public sealed record DrawingOp(string? Op, string? Handle, JsonElement? Value);

/// <summary>
/// A save: the operations since the version the editor started from, and the number of entities after them, which the
/// drawing list shows. <see cref="Origin"/> names the editor's tab, so it skips its own echo on the live channel.
/// </summary>
public sealed record ApplyOpsRequest(long Version, List<DrawingOp>? Ops, long? EntityCount, string? Origin);

/// <summary>The first value of an import's body (<see cref="DrawingService.ReplaceAsync"/>); the records follow it.</summary>
public sealed record ReplaceContentHeader(long Version, long? EntityCount, JsonElement? Head);

/// <summary>
/// The editor's server side (docs/mercator_PRD.md D13, D14, D29, D32, S3): drawings, their records in chunks, saves as
/// operations, and the live channel. The server never parses a record: it stores each as the editor's JSON, keyed by
/// handle. Every value reaches RavenDB as a parameter or a patch argument; nothing is spliced into a query or a script
/// (CLAUDE.md, "RavenDB queries").
/// </summary>
public sealed partial class DrawingService
{
    [Inject] private readonly IAsyncDocumentSession session;
    [Inject] private readonly IDocumentStore store;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly DrawingChannels channels;

    private MercatorQuotas Q => quotas.Value;

    /// <summary>
    /// A drawing key: the part after <c>Drawings/</c>, which the editor's URLs carry. It is the GUID Spark's id convention
    /// gives every document (<c>SparkDocumentStoreConventions</c>), for Spark's New and this API's create alike.
    /// </summary>
    [GeneratedRegex(@"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")]
    private static partial Regex DrawingKey();

    /// <summary>A record's handle, as the library writes it (D32): upper-case hex without leading zeros, at most 64 bits.</summary>
    [GeneratedRegex(@"^[1-9A-F][0-9A-F]{0,15}$")]
    internal static partial Regex Handle();

    /// <summary>A coordinate reference system as an EPSG code (D6).</summary>
    [GeneratedRegex(@"^EPSG:[0-9]{4,6}$")]
    private static partial Regex EpsgCode();

    /// <summary>Depth 1 gives up to 16 chunks, 3 up to 4,096: about 250 records per chunk at the 1M quota.</summary>
    internal const int MaxChunkDepth = 3;

    /// <summary>The chunk size a whole content aims for: a save rewrites each chunk it touches, so small chunks keep saves fast (S3).</summary>
    private const long TargetChunkBytes = 64 * 1024;

    /// <summary>The shallowest depth whose chunks average at most <see cref="TargetChunkBytes"/>.</summary>
    internal static int DepthFor(long bytes)
    {
        var depth = 1;
        while (depth < MaxChunkDepth && bytes / (1L << (4 * depth)) > TargetChunkBytes) depth++;
        return depth;
    }

    /// <summary>
    /// A record's chunk: the first <paramref name="depth"/> hex digits of a 32-bit hash of its handle (D32). Handles count
    /// up from 1, so their own leading digits would crowd the records into a few chunks; the hash spreads them as evenly
    /// as D13's random ids did. A chunk of one depth is the union of the deeper chunks it prefixes.
    /// </summary>
    /// <remarks>
    /// FNV-1a, then MurmurHash3's finalizer: FNV-1a alone mixes the top bits of short, similar strings poorly, and the
    /// leading digits are those bits. For handles 1 to n, χ²/df over the chunks was 10.0 at depth 1 (n = 16,000), 2.1 at
    /// depth 2 (n = 600) and 1.5 at depth 3 (n = 1M); with the finalizer 1.04, 1.02 and 0.99, as random ids give.
    /// </remarks>
    internal static string ChunkKeyOf(string handle, int depth)
    {
        var hash = 2166136261u;
        foreach (var c in handle)
        {
            hash ^= c;
            hash *= 16777619u;
        }
        hash ^= hash >> 16;
        hash *= 0x85ebca6bu;
        hash ^= hash >> 13;
        hash *= 0xc2b2ae35u;
        hash ^= hash >> 16;
        return hash.ToString("x8")[..depth];
    }

    internal static string DrawingId(string key) => $"Drawings/{key}";
    internal static string ContentId(string key) => $"DrawingContents/{key}";
    internal static string ChunkPrefix(string key) => $"DrawingChunks/{key}/";
    internal static string ChunkId(string key, string chunk) => $"DrawingChunks/{key}/{chunk}";
    private static string KeyOf(string drawingId) => drawingId["Drawings/".Length..];

    // ---------------------------------------------------------------- drawings

    public async Task<IResult> CreateAsync(CreateDrawingRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (request.Crs is { } crs && !EpsgCode().IsMatch(crs)) return Problem(400, "drawing.crs", "The coordinate system is an EPSG code, such as EPSG:31370.");
        if (request.VerticalDatum is { Length: > 0 } vd && !EpsgCode().IsMatch(vd)) return Problem(400, "drawing.verticalDatum", "The vertical datum is an EPSG code, such as EPSG:5710.");

        if (await DrawingQuotaRefusalAsync(userId, ct) is { } refusal)
            return Problem(409, "quota.drawings", refusal);

        var now = DateTimeOffset.UtcNow;
        var drawing = new Drawing
        {
            Name = CleanName(request.Name),
            Crs = request.Crs ?? "EPSG:31370",
            VerticalDatum = request.VerticalDatum is { Length: > 0 } v ? v : null,
            Linework = request.Linework ?? LineworkMode.Linked,
            // The owner (D26): what History stamps on a drawing Spark's New stores; this write is not Spark's.
            CreatedBy = userId,
            CreatedAt = now,
            ModifiedBy = userId,
            ModifiedAt = now,
        };
        await session.StoreAsync(drawing, ct);
        await session.SaveChangesAsync(ct);
        // The content is made by the first save (EmptyContent), as for a drawing Spark's New stored.
        return TypedResults.Ok(new { key = KeyOf(drawing.Id!), id = drawing.Id, version = 1L });
    }

    /// <summary>
    /// Why <paramref name="userId"/> may not make another drawing, or null while one more fits the drawing quota (D29).
    /// The one rule for both ways a drawing is made: this API's create, and Spark's New (<c>DrawingActions</c>).
    /// </summary>
    public async Task<string?> DrawingQuotaRefusalAsync(string userId, CancellationToken ct)
    {
        // Not stale: a drawing made a moment ago must count, or quick creates pass the quota (seen: 6 of 5).
        var count = await session.Query<Drawing>()
            .Customize(x => x.WaitForNonStaleResults())
            .Where(d => d.CreatedBy == userId)
            .CountAsync(ct);
        return count >= Q.MaxDrawings ? $"You have {count} drawings, the most allowed is {Q.MaxDrawings}. Delete one first." : null;
    }

    /// <summary>The caller's drawings for the library page, newest change first, with the quota they count against.</summary>
    public async Task<IResult> ListAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var drawings = await session.Query<Drawing>()
            .Where(d => d.CreatedBy == userId)
            .OrderByDescending(d => d.ModifiedAt)
            .Take(Q.MaxDrawings)
            .ToListAsync(ct);
        return TypedResults.Ok(new
        {
            drawings = drawings.Select(d => new
            {
                key = KeyOf(d.Id!),
                d.Name,
                d.Crs,
                d.EntityCount,
                d.ContentBytes,
                d.ModifiedAt,
            }),
            storageBytes = drawings.Sum(d => d.ContentBytes),
            maxStorageBytes = Q.MaxStorageBytes,
            maxDrawings = Q.MaxDrawings,
        });
    }

    public async Task<IResult> UpdateAsync(string key, UpdateDrawingRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (request.Crs is { } crs)
        {
            if (!EpsgCode().IsMatch(crs)) return Problem(400, "drawing.crs", "The coordinate system is an EPSG code, such as EPSG:31370.");
            drawing.Crs = crs;
        }
        if (request.VerticalDatum is { } vd)
        {
            if (vd.Length > 0 && !EpsgCode().IsMatch(vd)) return Problem(400, "drawing.verticalDatum", "The vertical datum is an EPSG code, such as EPSG:5710.");
            drawing.VerticalDatum = vd.Length > 0 ? vd : null;
        }
        if (request.Name is not null) drawing.Name = CleanName(request.Name);
        if (request.Linework is { } linework) drawing.Linework = linework;
        Touch(drawing);
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { drawing.Name, drawing.Crs, drawing.VerticalDatum, linework = drawing.Linework.ToString() });
    }

    public async Task<IResult> DeleteAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        session.Delete(drawing);
        await session.SaveChangesAsync(ct);
        await DeleteContentAsync(drawing.Id!, ct);
        return TypedResults.NoContent();
    }

    /// <summary>The content head and every chunk of a drawing that is gone (also after a delete through the Spark page).</summary>
    public async Task DeleteContentAsync(string drawingId, CancellationToken ct)
    {
        var key = KeyOf(drawingId);
        using var s = store.OpenAsyncSession();
        var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct);
        if (content is null) return;
        s.Delete(content);
        foreach (var id in PossibleChunkIds(key, content.ChunkDepth)) s.Advanced.Defer(new DeleteCommandData(id, null));
        await s.SaveChangesAsync(ct);
    }

    // ---------------------------------------------------------------- content

    /// <summary>
    /// The drawing with its whole content, written as it streams from the database (S3). The head is read first and the
    /// chunks after it, so a save in between leaves the editor at an older version than its content: its next save
    /// answers 409 and it reloads. The reverse order could hide a lost update.
    /// </summary>
    public async Task<IResult> GetAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        var content = await session.LoadAsync<DrawingContent>(ContentId(key), ct) ?? EmptyContent(drawing, key);
        var storage = await StorageBytesAsync(drawing.CreatedBy!, ct);
        return new DrawingContentResult(store, key, drawing, content, Usage(drawing, content.RecordCount, storage));
    }

    /// <summary>
    /// Applies the editor's operations since <see cref="ApplyOpsRequest.Version"/> (D12, D13, S3). The head and the chunks
    /// the operations touch are read, merged in memory without parsing the records they leave alone, and written in one
    /// transaction with optimistic concurrency: every save changes the head, so two saves of the same version cannot
    /// both commit. A chunk that outgrows <see cref="MercatorQuotas.ChunkSplitBytes"/> splits the whole content one
    /// level deeper in the same transaction.
    /// </summary>
    /// <remarks>
    /// S3 measured the alternative, one patch script doing the same inside RavenDB: a 100-entity save took 320 ms at
    /// 100,000 entities, and 1,000 operations passed RavenDB's 10,000-statement limit for a script.
    /// </remarks>
    public async Task<IResult> ApplyAsync(string key, ApplyOpsRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        var ops = request.Ops ?? [];
        if (ops.Count == 0) return Problem(400, "ops.empty", "No changes to apply.");
        if (ops.Count > Q.MaxOpsPerSave) return Problem(400, "ops.large", $"At most {Q.MaxOpsPerSave} changes in one save.");
        foreach (var op in ops)
        {
            if (Validate(op) is { } invalid) return invalid;
        }
        if (request.EntityCount is < 0) return Problem(400, "content.entityCount", "The entity count is a number of entities.");

        var otherDrawings = await StorageBytesAsync(drawing.CreatedBy!, ct) - drawing.ContentBytes;
        using var s = store.OpenAsyncSession();
        s.Advanced.OptimisticConcurrencyMode = OptimisticConcurrencyMode.Writes;
        var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct) ?? await StoreEmptyContentAsync(s, drawing, key, ct);
        if (content.Version != request.Version) return VersionConflict(content.Version);

        var headBefore = content.Head.Length;
        if (ops.LastOrDefault(o => o.Op == "head") is { Value: { } head }) content.Head = head.GetRawText();

        // The last operation on a record wins; null deletes it.
        var changes = new Dictionary<string, Dictionary<string, JsonElement?>>();
        foreach (var op in ops.Where(o => o.Op is "upsert" or "delete"))
        {
            var chunkKey = ChunkKeyOf(op.Handle!, content.ChunkDepth);
            if (!changes.TryGetValue(chunkKey, out var chunkChanges)) changes[chunkKey] = chunkChanges = [];
            chunkChanges[op.Handle!] = op.Op == "upsert" ? op.Value : null;
        }

        var stored = await s.LoadAsync<DrawingChunk>(changes.Keys.Select(k => ChunkId(key, k)), ct);
        var merged = changes.ToDictionary(c => c.Key, c => Merge(stored[ChunkId(key, c.Key)]?.Json, c.Value));

        if (content.ChunkDepth < MaxChunkDepth && merged.Values.Any(m => m.Json.Length > Q.ChunkSplitBytes))
        {
            if (await SplitDeeperAsync(s, key, content, merged, ct) is { } tooBig) return tooBig;
        }
        else
        {
            if (merged.Values.Any(m => m.Json.Length > Q.MaxChunkBytes)) return ChunkFull();
            // The head's totals move by what each touched chunk gained or lost; the others are not read.
            content.Bytes += content.Head.Length - headBefore;
            foreach (var (chunkKey, chunk) in merged)
            {
                var existing = stored[ChunkId(key, chunkKey)];
                content.RecordCount += chunk.Count - (existing?.Count ?? 0);
                content.Bytes += (chunk.Count == 0 ? 0 : chunk.Json.Length) - (existing?.Json.Length ?? 0);
                if (chunk.Count == 0)
                {
                    if (existing is not null) s.Delete(existing);
                }
                else if (existing is null)
                {
                    await s.StoreAsync(new DrawingChunk { Id = ChunkId(key, chunkKey), DrawingId = content.DrawingId, Key = chunkKey, Count = chunk.Count, Json = chunk.Json }, ChunkId(key, chunkKey), ct);
                }
                else
                {
                    existing.Count = chunk.Count;
                    existing.Json = chunk.Json;
                }
            }
        }

        if (content.RecordCount > Q.MaxRecords) return RecordsQuota();
        if (otherDrawings + content.Bytes > Q.MaxStorageBytes) return StorageQuota();
        content.Version++;
        try
        {
            await s.SaveChangesAsync(ct);
        }
        catch (ConcurrencyException)
        {
            return VersionConflict(await CurrentVersionAsync(key, ct));
        }

        if (request.EntityCount is { } entities) drawing.EntityCount = entities;
        drawing.ContentBytes = content.Bytes;
        Touch(drawing);
        await session.SaveChangesAsync(ct);

        channels.Publish(key, content.Version, request.Origin, JsonSerializer.Serialize(ops.Select(o => new { op = o.Op, handle = o.Handle, value = o.Value })));
        return TypedResults.Ok(new { version = content.Version, usage = Usage(drawing, content.RecordCount, otherDrawings + content.Bytes) });
    }

    /// <summary>
    /// Moves every record one level deeper, or more, until each chunk is under the split size or the depth is the
    /// deepest, and recounts the head's totals: the chunks this save changed come from <paramref name="merged"/>, the
    /// others from the database. Only a depth of 1 or 2 splits, so this reads at most 256 chunks.
    /// </summary>
    private async Task<IResult?> SplitDeeperAsync(IAsyncDocumentSession s, string key, DrawingContent content, Dictionary<string, (string Json, long Count)> merged, CancellationToken ct)
    {
        var current = (await s.Advanced.LoadStartingWithAsync<DrawingChunk>(ChunkPrefix(key), pageSize: 4096, token: ct))
            .Where(c => c.Key.Length == content.ChunkDepth)
            .ToList();
        var documents = merged.Values.Select(m => m.Json)
            .Concat(current.Where(c => !merged.ContainsKey(c.Key)).Select(c => c.Json))
            .Select(json => JsonDocument.Parse(json))
            .ToList();
        try
        {
            IEnumerable<JsonProperty> All() => documents.SelectMany(d => d.RootElement.EnumerateObject());
            var depth = content.ChunkDepth;
            Dictionary<string, (string Json, long Count)> chunks;
            do chunks = Split(All(), ++depth);
            while (depth < MaxChunkDepth && chunks.Values.Any(c => c.Json.Length > Q.ChunkSplitBytes));
            if (chunks.Values.Any(c => c.Json.Length > Q.MaxChunkBytes)) return ChunkFull();

            // The keys of different depths differ in length, so no new chunk reuses an old chunk's id.
            foreach (var old in current)
                s.Advanced.Defer(new DeleteCommandData(old.Id!, null));
            foreach (var (chunkKey, chunk) in chunks)
                s.Advanced.Defer(new PutCommandData(ChunkId(key, chunkKey), null, ChunkDocument(content.DrawingId, chunkKey, chunk.Json, chunk.Count)));
            content.ChunkDepth = depth;
            content.RecordCount = chunks.Values.Sum(c => c.Count);
            content.Bytes = content.Head.Length + chunks.Values.Sum(c => (long)c.Json.Length);
            return null;
        }
        finally
        {
            foreach (var document in documents) document.Dispose();
        }
    }

    /// <summary>Writes <paramref name="json"/>'s records with <paramref name="changes"/> applied, copying the others as they are.</summary>
    internal static (string Json, long Count) Merge(string? json, IReadOnlyDictionary<string, JsonElement?> changes)
    {
        var pending = new Dictionary<string, JsonElement?>(changes);
        var buffer = new ArrayBufferWriter<byte>(json?.Length + 256 ?? 256);
        var count = 0L;
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            if (json is not null)
            {
                using var document = JsonDocument.Parse(json);
                foreach (var record in document.RootElement.EnumerateObject())
                {
                    if (!pending.Remove(record.Name, out var change)) record.WriteTo(writer);
                    else if (change is { } value)
                    {
                        writer.WritePropertyName(record.Name);
                        value.WriteTo(writer);
                    }
                    else continue;
                    count++;
                }
            }
            foreach (var (handle, change) in pending)
            {
                if (change is not { } value) continue;
                writer.WritePropertyName(handle);
                value.WriteTo(writer);
                count++;
            }
            writer.WriteEndObject();
        }
        return (System.Text.Encoding.UTF8.GetString(buffer.WrittenSpan), count);
    }

    /// <summary>
    /// Replaces the whole content (an import, D13, D32), read as it streams: <paramref name="body"/> is a sequence of
    /// JSON values, a <see cref="ReplaceContentHeader"/> and then each record as <c>[handle, record]</c>. The editor
    /// sends it gzip'd, and the request decompression stops a body past the endpoint's size limit once decompressed
    /// (<see cref="MercatorQuotas.MaxImportBytes"/>). The records are grouped by their deepest chunk as they arrive, the
    /// depth is chosen once the size is known, and everything is written in one transaction with the head, whose
    /// version is checked with optimistic concurrency.
    /// </summary>
    public async Task<IResult> ReplaceAsync(string key, Stream body, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;

        ReplaceContentHeader? header = null;
        var groups = new RecordGroups();
        try
        {
            await foreach (var value in JsonSerializer.DeserializeAsyncEnumerable<JsonElement>(body, topLevelValues: true, JsonSerializerOptions.Web, ct))
            {
                if (header is null)
                {
                    header = value.ValueKind == JsonValueKind.Object ? value.Deserialize<ReplaceContentHeader>(JsonSerializerOptions.Web) : null;
                    if (header is not { Head.ValueKind: JsonValueKind.Object } || header.EntityCount is < 0)
                        return Problem(400, "content.header", "An import starts with its version, entity count and head.");
                    continue;
                }
                if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() != 2
                    || value[0].GetString() is not { } handle || !Handle().IsMatch(handle) || value[1].ValueKind != JsonValueKind.Object)
                    return Problem(400, "content.record", "Each record is [handle, record], its handle upper-case hex.");
                if (!groups.Add(handle, value[1])) return Problem(400, "content.duplicate", $"Two records have handle {handle}.");
                if (groups.Count > Q.MaxRecords) return RecordsQuota();
            }
        }
        catch (JsonException)
        {
            return Problem(400, "content.json", "The import is not a sequence of JSON values.");
        }
        catch (BadHttpRequestException tooLarge) when (tooLarge.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return Problem(413, "content.size", $"An import holds at most {Q.MaxImportBytes / (1024 * 1024)} MB of records.");
        }
        if (header is null) return Problem(400, "content.header", "An import starts with its version, entity count and head.");

        var headJson = header.Head!.Value.GetRawText();
        var depth = DepthFor(groups.Bytes);
        while (depth < MaxChunkDepth && groups.LargestChunkBytes(depth) > Q.ChunkSplitBytes) depth++;
        if (groups.LargestChunkBytes(depth) > Q.MaxChunkBytes) return ChunkFull();
        var chunks = groups.Chunks(depth);
        var bytes = headJson.Length + chunks.Values.Sum(c => (long)c.Json.Length);
        var otherDrawings = await StorageBytesAsync(drawing.CreatedBy!, ct) - drawing.ContentBytes;
        if (otherDrawings + bytes > Q.MaxStorageBytes) return StorageQuota();

        using (var s = store.OpenAsyncSession())
        {
            s.Advanced.OptimisticConcurrencyMode = OptimisticConcurrencyMode.Writes;
            var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct) ?? await StoreEmptyContentAsync(s, drawing, key, ct);
            if (content.Version != header.Version) return VersionConflict(content.Version);
            // Deferred puts overwrite a chunk without loading it first; they commit in one transaction with the head.
            var newIds = chunks.Keys.Select(k => ChunkId(key, k)).ToHashSet();
            foreach (var old in PossibleChunkIds(key, content.ChunkDepth).Where(id => !newIds.Contains(id)))
                s.Advanced.Defer(new DeleteCommandData(old, null));
            foreach (var (chunkKey, chunk) in chunks)
                s.Advanced.Defer(new PutCommandData(ChunkId(key, chunkKey), null, ChunkDocument(drawing.Id!, chunkKey, chunk.Json, chunk.Count)));
            content.ChunkDepth = depth;
            content.Head = headJson;
            content.RecordCount = groups.Count;
            content.Bytes = bytes;
            content.Version++;
            try
            {
                await s.SaveChangesAsync(ct);
            }
            catch (ConcurrencyException)
            {
                return VersionConflict(await CurrentVersionAsync(key, ct));
            }
            if (header.EntityCount is { } entities) drawing.EntityCount = entities;
            drawing.ContentBytes = bytes;
            Touch(drawing);
            await session.SaveChangesAsync(ct);
            return TypedResults.Ok(new { version = content.Version, usage = Usage(drawing, content.RecordCount, otherDrawings + bytes) });
        }
    }

    /// <summary>
    /// An import's records as they arrive, grouped by their chunk at the deepest depth, each group as the members of a
    /// JSON object (<c>"1F":{…},"20":{…}</c>). A chunk of a shallower depth joins the groups it prefixes.
    /// </summary>
    internal sealed class RecordGroups
    {
        private readonly Dictionary<string, (ArrayBufferWriter<byte> Buffer, long Count)> groups = [];
        private readonly HashSet<string> handles = new(StringComparer.Ordinal);
        private readonly Utf8JsonWriter writer = new(new ArrayBufferWriter<byte>(), new JsonWriterOptions { SkipValidation = true });

        public long Count { get; private set; }

        /// <summary>Every group's members, in UTF-8 bytes.</summary>
        public long Bytes { get; private set; }

        /// <summary>Adds a record; false when a record with its handle came before.</summary>
        public bool Add(string handle, JsonElement record)
        {
            if (!handles.Add(handle)) return false;
            var key = ChunkKeyOf(handle, MaxChunkDepth);
            var (buffer, count) = groups.TryGetValue(key, out var group) ? group : (new ArrayBufferWriter<byte>(), 0);
            var before = buffer.WrittenCount;
            if (count > 0) buffer.Write(","u8);
            writer.Reset(buffer);
            writer.WritePropertyName(handle);
            record.WriteTo(writer);
            writer.Flush();
            groups[key] = (buffer, count + 1);
            Count++;
            Bytes += buffer.WrittenCount - before;
            return true;
        }

        /// <summary>The largest chunk's JSON at <paramref name="depth"/>, in UTF-8 bytes, with its braces and commas.</summary>
        public long LargestChunkBytes(int depth)
            => groups.GroupBy(g => g.Key[..depth]).Select(c => 2 + c.Sum(g => (long)g.Value.Buffer.WrittenCount) + c.Count() - 1).DefaultIfEmpty(0).Max();

        /// <summary>The chunks at <paramref name="depth"/>, each a JSON object keyed by handle.</summary>
        public Dictionary<string, (string Json, long Count)> Chunks(int depth)
        {
            var result = new Dictionary<string, (string Json, long Count)>();
            foreach (var chunk in groups.GroupBy(g => g.Key[..depth]))
            {
                var buffer = new ArrayBufferWriter<byte>();
                buffer.Write("{"u8);
                var first = true;
                foreach (var (_, group) in chunk.OrderBy(g => g.Key, StringComparer.Ordinal))
                {
                    if (!first) buffer.Write(","u8);
                    buffer.Write(group.Buffer.WrittenSpan);
                    first = false;
                }
                buffer.Write("}"u8);
                result[chunk.Key] = (System.Text.Encoding.UTF8.GetString(buffer.WrittenSpan), chunk.Sum(g => g.Value.Count));
            }
            return result;
        }
    }

    /// <summary>
    /// Every chunk id a content of <paramref name="depth"/> can have (16, 256 or 4,096), without reading any: a split
    /// replaces all chunks in one transaction, so no chunk of another depth exists. Deleting one that is absent is a no-op.
    /// </summary>
    internal static IEnumerable<string> PossibleChunkIds(string key, int depth)
    {
        for (var i = 0; i < 1 << (4 * depth); i++) yield return ChunkId(key, i.ToString($"x{depth}"));
    }

    private static DynamicJsonValue ChunkDocument(string drawingId, string chunkKey, string json, long count) => new()
    {
        [nameof(DrawingChunk.DrawingId)] = drawingId,
        [nameof(DrawingChunk.Key)] = chunkKey,
        [nameof(DrawingChunk.Count)] = count,
        [nameof(DrawingChunk.Json)] = json,
        ["@metadata"] = new DynamicJsonValue
        {
            ["@collection"] = "DrawingChunks",
            ["Raven-Clr-Type"] = "Mercator.Entities.DrawingChunk, Mercator.Library",
        },
    };

    /// <summary>Groups records by their chunk at <paramref name="depth"/>, each group as one JSON object.</summary>
    internal static Dictionary<string, (string Json, long Count)> Split(IEnumerable<JsonProperty> records, int depth)
    {
        var writers = new Dictionary<string, (ArrayBufferWriter<byte> Buffer, Utf8JsonWriter Writer, long Count)>();
        foreach (var record in records)
        {
            var chunkKey = ChunkKeyOf(record.Name, depth);
            if (!writers.TryGetValue(chunkKey, out var w))
            {
                var buffer = new ArrayBufferWriter<byte>();
                var writer = new Utf8JsonWriter(buffer);
                writer.WriteStartObject();
                w = (buffer, writer, 0);
            }
            record.WriteTo(w.Writer);
            writers[chunkKey] = (w.Buffer, w.Writer, w.Count + 1);
        }
        var result = new Dictionary<string, (string Json, long Count)>();
        foreach (var (chunkKey, w) in writers)
        {
            w.Writer.WriteEndObject();
            w.Writer.Flush();
            result[chunkKey] = (System.Text.Encoding.UTF8.GetString(w.Buffer.WrittenSpan), w.Count);
            w.Writer.Dispose();
        }
        return result;
    }

    private IResult? Validate(DrawingOp op)
    {
        switch (op.Op)
        {
            case "upsert":
                if (op.Handle is null || !Handle().IsMatch(op.Handle)) return Problem(400, "ops.handle", "A record's handle is upper-case hex.");
                if (op.Value is not { ValueKind: JsonValueKind.Object }) return Problem(400, "ops.value", "An upsert needs the record as an object.");
                return null;
            case "delete":
                return op.Handle is not null && Handle().IsMatch(op.Handle) ? null : Problem(400, "ops.handle", "A record's handle is upper-case hex.");
            case "head":
                return op.Value is { ValueKind: JsonValueKind.Object } ? null : Problem(400, "ops.value", "The head is an object.");
            default:
                return Problem(400, "ops.op", "Each change is upsert, delete or head.");
        }
    }

    // ---------------------------------------------------------------- helpers

    internal async Task<(Drawing? Drawing, IResult? Error)> LoadOwnedAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return (null, TypedResults.Unauthorized());
        if (!DrawingKey().IsMatch(key)) return (null, TypedResults.NotFound());
        var drawing = await session.LoadAsync<Drawing>(DrawingId(key), ct);
        // Someone else's drawing answers 404, not 403, so ids of other users' drawings don't leak (D26).
        if (drawing is null || drawing.CreatedBy != userId) return (null, TypedResults.NotFound());
        return (drawing, null);
    }

    private async Task<DrawingContent?> HeadAsync(string key, CancellationToken ct)
    {
        // The patch ran outside this session: a fresh one reads the result.
        using var fresh = store.OpenAsyncSession();
        return await fresh.LoadAsync<DrawingContent>(ContentId(key), ct);
    }

    private async Task<long> CurrentVersionAsync(string key, CancellationToken ct) => (await HeadAsync(key, ct))?.Version ?? 1;

    /// <summary>
    /// The content of a drawing nothing has saved yet: version 1 and an empty head. A drawing is made without one (this
    /// API's create, Spark's New); its first save stores it.
    /// </summary>
    private static DrawingContent EmptyContent(Drawing drawing, string key) => new() { Id = ContentId(key), DrawingId = drawing.Id!, Version = 1, Bytes = 2 };

    /// <summary>
    /// Stores <see cref="EmptyContent"/> in <paramref name="s"/> for the save to fill. Under the session's optimistic
    /// concurrency it is stored as new, so two first saves at once conflict (409) instead of one overwriting the other.
    /// </summary>
    private static async Task<DrawingContent> StoreEmptyContentAsync(IAsyncDocumentSession s, Drawing drawing, string key, CancellationToken ct)
    {
        var content = EmptyContent(drawing, key);
        await s.StoreAsync(content, content.Id, ct);
        return content;
    }

    private async Task<long> StorageBytesAsync(string ownerId, CancellationToken ct)
        => (await session.Query<Drawing>().Where(d => d.CreatedBy == ownerId).Select(d => d.ContentBytes).ToListAsync(ct)).Sum();

    private void Touch(Drawing drawing)
    {
        drawing.ModifiedAt = DateTimeOffset.UtcNow;
        drawing.ModifiedBy = access.UserId;
    }

    private static string CleanName(string? name)
        => string.IsNullOrWhiteSpace(name) ? "Untitled" : name.Trim()[..Math.Min(name.Trim().Length, 200)];

    private object Usage(Drawing drawing, long recordCount, long storageBytes) => new
    {
        entityCount = drawing.EntityCount,
        recordCount,
        maxRecords = Q.MaxRecords,
        contentBytes = drawing.ContentBytes,
        storageBytes,
        maxStorageBytes = Q.MaxStorageBytes,
        maxDrawings = Q.MaxDrawings,
        maxOpsPerSave = Q.MaxOpsPerSave,
        maxImportBytes = Q.MaxImportBytes,
    };

    private static IResult VersionConflict(long current)
        => TypedResults.Json(new { code = "content.version", message = "The drawing changed elsewhere (another tab?). Reload to continue.", version = current }, statusCode: 409);

    private static IResult Problem(int status, string code, string message)
        => TypedResults.Json(new { code, message }, statusCode: status);

    private IResult RecordsQuota()
        => Problem(413, "quota.records", $"A drawing holds at most {Q.MaxRecords:N0} objects.");

    private IResult StorageQuota()
        => Problem(413, "quota.storage", $"Your drawings may use at most {Q.MaxStorageBytes / (1024 * 1024)} MB together. Delete something first.");

    private static IResult ChunkFull()
        => Problem(413, "content.chunk", "Too much content shares one storage chunk; split the largest entities (hatches, polylines) into smaller ones.");
}

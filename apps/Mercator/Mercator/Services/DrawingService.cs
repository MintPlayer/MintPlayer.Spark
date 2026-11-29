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
using System.Text.Json.Nodes;
using Raven.Client.Documents.Session;
using Raven.Client.Exceptions;
using Sparrow.Json.Parsing;

namespace Mercator.Services;

public sealed record CreateDrawingRequest(string? Name, string? Crs, string? VerticalDatum, [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework);
public sealed record UpdateDrawingRequest(string? Name, string? Crs, string? VerticalDatum, [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework);

/// <summary>
/// One change to a drawing's content (D12, D13): <c>upsert</c> or <c>delete</c> an entity by <see cref="Id"/>, or
/// <c>table</c> / <c>table-remove</c> a value in the tables at <see cref="Path"/>.
/// </summary>
public sealed record DrawingOp(string? Op, string? Id, List<string>? Path, JsonElement? Value);

/// <summary>A save: the operations since the version the editor started from. <see cref="Origin"/> names the editor's tab, so it skips its own echo on the live channel.</summary>
public sealed record ApplyOpsRequest(long Version, List<DrawingOp>? Ops, string? Origin);

/// <summary>A whole content at once (an import, or a drawing too changed to send as operations).</summary>
public sealed record ReplaceContentRequest(long Version, JsonElement? Tables, JsonElement? Entities);

/// <summary>
/// The editor's server side (docs/mercator_PRD.md D13, D14, D29, S3): drawings, their content in id-prefix chunks, saves
/// as operations, and the live channel. Every value reaches RavenDB as a parameter or a patch argument; nothing is
/// spliced into a query or a script (CLAUDE.md, "RavenDB queries").
/// </summary>
public sealed partial class DrawingService
{
    [Inject] private readonly IAsyncDocumentSession session;
    [Inject] private readonly IDocumentStore store;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly DrawingChannels channels;

    private MercatorQuotas Q => quotas.Value;

    /// <summary>A drawing key: the part after <c>Drawings/</c>, which the editor's URLs carry.</summary>
    [GeneratedRegex(@"^[a-f0-9]{32}$")]
    private static partial Regex DrawingKey();

    /// <summary>An entity id: 16 random hex digits, so the leading digits spread the entities evenly over the chunks.</summary>
    [GeneratedRegex(@"^[a-f0-9]{16}$")]
    internal static partial Regex EntityId();

    /// <summary>A coordinate reference system as an EPSG code (D6).</summary>
    [GeneratedRegex(@"^EPSG:[0-9]{4,6}$")]
    private static partial Regex EpsgCode();

    private static readonly HashSet<string> ForbiddenSegments = ["__proto__", "constructor", "prototype"];

    /// <summary>Depth 1 gives up to 16 chunks, 3 up to 4,096: about 250 entities per chunk at the 1M quota.</summary>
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

        var count = await session.Query<Drawing>().Where(d => d.OwnerId == userId).CountAsync(ct);
        if (count >= Q.MaxDrawings)
            return Problem(409, "quota.drawings", $"You have {count} drawings, the most allowed is {Q.MaxDrawings}. Delete one first.");

        var key = Guid.NewGuid().ToString("N");
        var now = DateTimeOffset.UtcNow;
        var drawing = new Drawing
        {
            Id = DrawingId(key),
            Name = CleanName(request.Name),
            OwnerId = userId,
            Crs = request.Crs ?? "EPSG:31370",
            VerticalDatum = request.VerticalDatum is { Length: > 0 } v ? v : null,
            Linework = request.Linework ?? LineworkMode.Linked,
            ContentBytes = 2,
            CreatedBy = userId,
            CreatedAt = now,
            ModifiedBy = userId,
            ModifiedAt = now,
        };
        await session.StoreAsync(drawing, drawing.Id, ct);
        await session.StoreAsync(new DrawingContent { Id = ContentId(key), DrawingId = drawing.Id, OwnerId = userId, Version = 1, Bytes = 2 }, ContentId(key), ct);
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { key, id = drawing.Id, version = 1L });
    }

    /// <summary>The caller's drawings for the library page, newest change first, with the quota they count against.</summary>
    public async Task<IResult> ListAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var drawings = await session.Query<Drawing>()
            .Where(d => d.OwnerId == userId)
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
        var content = await session.LoadAsync<DrawingContent>(ContentId(key), ct);
        if (content is null) return TypedResults.NotFound();
        var storage = await StorageBytesAsync(drawing.OwnerId!, ct);
        return new DrawingContentResult(store, key, drawing, content, Usage(drawing, storage));
    }

    /// <summary>
    /// Applies the editor's operations since <see cref="ApplyOpsRequest.Version"/> (D12, D13, S3). The head and the chunks
    /// the operations touch are read, merged in memory without parsing the entities they leave alone, and written in one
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

        var otherDrawings = await StorageBytesAsync(drawing.OwnerId!, ct) - drawing.ContentBytes;
        using var s = store.OpenAsyncSession();
        s.Advanced.OptimisticConcurrencyMode = OptimisticConcurrencyMode.Writes;
        var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct);
        if (content is null || content.Version != request.Version) return VersionConflict(content?.Version ?? 0);

        var tablesBefore = content.Tables.Length;
        if (ops.Any(o => o.Op is "table" or "table-remove")) content.Tables = ApplyTableOps(content.Tables, ops);

        // The last operation on an entity wins; null deletes it.
        var changes = new Dictionary<string, Dictionary<string, JsonElement?>>();
        foreach (var op in ops.Where(o => o.Op is "upsert" or "delete"))
        {
            var chunkKey = op.Id![..content.ChunkDepth];
            if (!changes.TryGetValue(chunkKey, out var chunkChanges)) changes[chunkKey] = chunkChanges = [];
            chunkChanges[op.Id] = op.Op == "upsert" ? op.Value : null;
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
            content.Bytes += content.Tables.Length - tablesBefore;
            foreach (var (chunkKey, chunk) in merged)
            {
                var existing = stored[ChunkId(key, chunkKey)];
                content.EntityCount += chunk.Count - (existing?.Count ?? 0);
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

        if (content.EntityCount > Q.MaxEntities) return Problem(413, "quota.entities", $"A drawing holds at most {Q.MaxEntities:N0} entities.");
        if (otherDrawings + content.Bytes > Q.MaxStorageBytes)
            return Problem(413, "quota.storage", $"Your drawings may use at most {Q.MaxStorageBytes / (1024 * 1024)} MB together. Delete something first.");
        content.Version++;
        try
        {
            await s.SaveChangesAsync(ct);
        }
        catch (ConcurrencyException)
        {
            return VersionConflict(await CurrentVersionAsync(key, ct));
        }

        drawing.EntityCount = content.EntityCount;
        drawing.ContentBytes = content.Bytes;
        Touch(drawing);
        await session.SaveChangesAsync(ct);

        channels.Publish(key, content.Version, request.Origin, JsonSerializer.Serialize(ops.Select(o => new { op = o.Op, id = o.Id, path = o.Path, value = o.Value })));
        return TypedResults.Ok(new { version = content.Version, usage = Usage(drawing, otherDrawings + content.Bytes) });
    }

    /// <summary>
    /// Moves every entity one level deeper, or more, until each chunk is under the split size or the depth is the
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
            content.EntityCount = chunks.Values.Sum(c => c.Count);
            content.Bytes = content.Tables.Length + chunks.Values.Sum(c => (long)c.Json.Length);
            return null;
        }
        finally
        {
            foreach (var document in documents) document.Dispose();
        }
    }

    /// <summary>Writes <paramref name="json"/>'s entities with <paramref name="changes"/> applied, copying the others as they are.</summary>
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
                foreach (var entity in document.RootElement.EnumerateObject())
                {
                    if (!pending.Remove(entity.Name, out var change)) entity.WriteTo(writer);
                    else if (change is { } value)
                    {
                        writer.WritePropertyName(entity.Name);
                        value.WriteTo(writer);
                    }
                    else continue;
                    count++;
                }
            }
            foreach (var (id, change) in pending)
            {
                if (change is not { } value) continue;
                writer.WritePropertyName(id);
                value.WriteTo(writer);
                count++;
            }
            writer.WriteEndObject();
        }
        return (System.Text.Encoding.UTF8.GetString(buffer.WrittenSpan), count);
    }

    /// <summary>
    /// The <c>table</c> and <c>table-remove</c> operations on the tables (layers, styles, views): a path of object keys
    /// or array indexes, missing objects created on the way.
    /// </summary>
    internal static string ApplyTableOps(string tables, IEnumerable<DrawingOp> ops)
    {
        var root = JsonNode.Parse(tables) as JsonObject ?? [];
        foreach (var op in ops.Where(o => o.Op is "table" or "table-remove"))
        {
            JsonNode target = root;
            foreach (var segment in op.Path![..^1])
            {
                var next = Child(target, segment);
                if (next is not JsonObject and not JsonArray)
                {
                    next = new JsonObject();
                    if (!SetChild(target, segment, next)) break;
                }
                target = next;
            }
            var last = op.Path[^1];
            if (op.Op == "table")
                SetChild(target, last, op.Value is { } value ? JsonNode.Parse(value.GetRawText()) : null);
            else if (target is JsonArray array && int.TryParse(last, out var index) && index >= 0 && index < array.Count)
                array.RemoveAt(index);
            else if (target is JsonObject obj)
                obj.Remove(last);
        }
        return root.ToJsonString();

        static JsonNode? Child(JsonNode node, string segment) => node switch
        {
            JsonObject obj => obj[segment],
            JsonArray array when int.TryParse(segment, out var i) && i >= 0 && i < array.Count => array[i],
            _ => null,
        };

        static bool SetChild(JsonNode node, string segment, JsonNode? value)
        {
            switch (node)
            {
                case JsonObject obj:
                    obj[segment] = value;
                    return true;
                case JsonArray array when int.TryParse(segment, out var i) && i >= 0 && i <= array.Count:
                    if (i == array.Count) array.Add(value);
                    else array[i] = value;
                    return true;
                default:
                    return false;
            }
        }
    }

    /// <summary>
    /// Replaces the whole content (an import): the tables and every entity, split into chunks at a depth chosen from the
    /// content's size. The head's version is checked with optimistic concurrency.
    /// </summary>
    public async Task<IResult> ReplaceAsync(string key, ReplaceContentRequest request, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (request.Entities is not { ValueKind: JsonValueKind.Object } entities) return Problem(400, "content.entities", "The entities are an object keyed by entity id.");
        var tables = request.Tables is { ValueKind: JsonValueKind.Object } t ? t.GetRawText() : "{}";

        var count = 0L;
        foreach (var entity in entities.EnumerateObject())
        {
            if (!EntityId().IsMatch(entity.Name) || entity.Value.ValueKind != JsonValueKind.Object)
                return Problem(400, "content.entity", "Each entity has a 16-digit hex id and is an object.");
            count++;
        }
        if (count > Q.MaxEntities) return Problem(413, "quota.entities", $"A drawing holds at most {Q.MaxEntities:N0} entities.");

        var depth = DepthFor(entities.GetRawText().Length);
        var chunks = Split(entities.EnumerateObject(), depth);
        while (depth < MaxChunkDepth && chunks.Values.Any(c => c.Json.Length > Q.ChunkSplitBytes))
            chunks = Split(entities.EnumerateObject(), ++depth);
        if (chunks.Values.Any(c => c.Json.Length > Q.MaxChunkBytes)) return ChunkFull();
        var bytes = tables.Length + chunks.Values.Sum(c => (long)c.Json.Length);
        var otherDrawings = await StorageBytesAsync(drawing.OwnerId!, ct) - drawing.ContentBytes;
        if (otherDrawings + bytes > Q.MaxStorageBytes)
            return Problem(413, "quota.storage", $"Your drawings may use at most {Q.MaxStorageBytes / (1024 * 1024)} MB together. Delete something first.");

        using (var s = store.OpenAsyncSession())
        {
            s.Advanced.OptimisticConcurrencyMode = OptimisticConcurrencyMode.Writes;
            var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct);
            if (content is null || content.Version != request.Version) return VersionConflict(content?.Version ?? 0);
            // Deferred puts overwrite a chunk without loading it first; they commit in one transaction with the head.
            var newIds = chunks.Keys.Select(k => ChunkId(key, k)).ToHashSet();
            foreach (var old in PossibleChunkIds(key, content.ChunkDepth).Where(id => !newIds.Contains(id)))
                s.Advanced.Defer(new DeleteCommandData(old, null));
            foreach (var (chunkKey, chunk) in chunks)
                s.Advanced.Defer(new PutCommandData(ChunkId(key, chunkKey), null, ChunkDocument(drawing.Id!, chunkKey, chunk.Json, chunk.Count)));
            content.ChunkDepth = depth;
            content.Tables = tables;
            content.EntityCount = count;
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
            drawing.EntityCount = count;
            drawing.ContentBytes = bytes;
            Touch(drawing);
            await session.SaveChangesAsync(ct);
            return TypedResults.Ok(new { version = content.Version, usage = Usage(drawing, otherDrawings + bytes) });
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

    /// <summary>Groups entities by the first <paramref name="depth"/> characters of their id, each group as one JSON object.</summary>
    internal static Dictionary<string, (string Json, long Count)> Split(IEnumerable<JsonProperty> entities, int depth)
    {
        var writers = new Dictionary<string, (ArrayBufferWriter<byte> Buffer, Utf8JsonWriter Writer, long Count)>();
        foreach (var entity in entities)
        {
            var chunkKey = entity.Name[..depth];
            if (!writers.TryGetValue(chunkKey, out var w))
            {
                var buffer = new ArrayBufferWriter<byte>();
                var writer = new Utf8JsonWriter(buffer);
                writer.WriteStartObject();
                w = (buffer, writer, 0);
            }
            entity.WriteTo(w.Writer);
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
                if (op.Id is null || !EntityId().IsMatch(op.Id)) return Problem(400, "ops.id", "An entity id is 16 hex digits.");
                if (op.Value is not { ValueKind: JsonValueKind.Object }) return Problem(400, "ops.value", "An upsert needs the entity as an object.");
                return null;
            case "delete":
                return op.Id is not null && EntityId().IsMatch(op.Id) ? null : Problem(400, "ops.id", "An entity id is 16 hex digits.");
            case "table":
            case "table-remove":
                if (op.Path is not { Count: > 0 and <= 16 } path || path.Any(s => string.IsNullOrEmpty(s) || s.Length > 128 || ForbiddenSegments.Contains(s)))
                    return Problem(400, "ops.path", "A table change has an invalid path.");
                if (op.Op == "table" && op.Value is null) return Problem(400, "ops.value", "A table change needs a value.");
                return null;
            default:
                return Problem(400, "ops.op", "Each change is upsert, delete, table or table-remove.");
        }
    }

    // ---------------------------------------------------------------- helpers

    internal async Task<(Drawing? Drawing, IResult? Error)> LoadOwnedAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return (null, TypedResults.Unauthorized());
        if (!DrawingKey().IsMatch(key)) return (null, TypedResults.NotFound());
        var drawing = await session.LoadAsync<Drawing>(DrawingId(key), ct);
        // Someone else's drawing answers 404, not 403, so ids of other users' drawings don't leak (D26).
        if (drawing is null || drawing.OwnerId != userId) return (null, TypedResults.NotFound());
        return (drawing, null);
    }

    private async Task<DrawingContent?> HeadAsync(string key, CancellationToken ct)
    {
        // The patch ran outside this session: a fresh one reads the result.
        using var fresh = store.OpenAsyncSession();
        return await fresh.LoadAsync<DrawingContent>(ContentId(key), ct);
    }

    private async Task<long> CurrentVersionAsync(string key, CancellationToken ct) => (await HeadAsync(key, ct))?.Version ?? 0;

    private async Task<long> StorageBytesAsync(string ownerId, CancellationToken ct)
        => (await session.Query<Drawing>().Where(d => d.OwnerId == ownerId).Select(d => d.ContentBytes).ToListAsync(ct)).Sum();

    private void Touch(Drawing drawing)
    {
        drawing.ModifiedAt = DateTimeOffset.UtcNow;
        drawing.ModifiedBy = access.UserId;
    }

    private static string CleanName(string? name)
        => string.IsNullOrWhiteSpace(name) ? "Untitled" : name.Trim()[..Math.Min(name.Trim().Length, 200)];

    private object Usage(Drawing drawing, long storageBytes) => new
    {
        entityCount = drawing.EntityCount,
        maxEntities = Q.MaxEntities,
        contentBytes = drawing.ContentBytes,
        storageBytes,
        maxStorageBytes = Q.MaxStorageBytes,
        maxDrawings = Q.MaxDrawings,
        maxOpsPerSave = Q.MaxOpsPerSave,
    };

    private static IResult VersionConflict(long current)
        => TypedResults.Json(new { code = "content.version", message = "The drawing changed elsewhere (another tab?). Reload to continue.", version = current }, statusCode: 409);

    private static IResult Problem(int status, string code, string message)
        => TypedResults.Json(new { code, message }, statusCode: status);

    private static IResult ChunkFull()
        => Problem(413, "content.chunk", "Too much content shares one storage chunk; split the largest entities (hatches, polylines) into smaller ones.");
}

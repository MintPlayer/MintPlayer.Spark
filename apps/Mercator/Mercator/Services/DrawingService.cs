using System.Buffers;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using Raven.Client;
using Raven.Client.Documents;
using Raven.Client.Documents.Attachments;
using Raven.Client.Documents.Commands.Batches;
using Raven.Client.Documents.Linq;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Operations.Attachments;
using Raven.Client.Documents.Queries;
using Raven.Client.Documents.Session;
using Raven.Client.Exceptions;
using Sparrow.Json.Parsing;

namespace Mercator.Services;

public sealed record CreateDrawingRequest(string? Name, string? Crs, string? VerticalDatum, [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework);
public sealed record UpdateDrawingRequest(string? Name, string? Crs, string? VerticalDatum, [property: JsonConverter(typeof(JsonStringEnumConverter<LineworkMode>))] LineworkMode? Linework);

/// <summary>
/// One change to a drawing's content (D12, D13, D32, D33): <c>upsert</c> or <c>delete</c> a record by its
/// <see cref="Handle"/>, in the cell <see cref="Cell"/> names, or in the head when it names none; or <c>head</c>, the
/// document's own members as <see cref="Value"/>.
/// </summary>
public sealed record DrawingOp(string? Op, string? Handle, string? Cell, JsonElement? Value);

/// <summary>
/// A cell a save touched, as the editor counts it afterwards: its entities, what they draw (§5.16) and their box
/// (<c>[minX, minY, maxX, maxY]</c>, or empty when none has one). The server never parses a record, so it takes them from
/// the editor (D33).
/// </summary>
public sealed record DrawingCellState(string? Cell, long? Entities, double[]? Box, long? Primitives = null);

/// <summary>
/// A save: the operations since the version the editor started from, the touched cells' counts and boxes, and the number
/// of entities after them, which the drawing list shows. <see cref="Origin"/> names the editor's tab, so it skips its own
/// echo on the live channel.
/// </summary>
public sealed record ApplyOpsRequest(long Version, List<DrawingOp>? Ops, List<DrawingCellState>? Cells, long? EntityCount, string? Origin);

/// <summary>
/// The editor's server side (docs/mercator_PRD.md D13, D14, D29, D32, D33, §5.14): drawings, their content (the head's
/// records in chunks, the entities in cells, both under the content's generation), saves as operations, and the live
/// channel. The server never parses a record: it stores each as the editor's JSON, keyed by handle. Every value reaches
/// RavenDB as a parameter or a patch argument; nothing is spliced into a query or a script (CLAUDE.md, "RavenDB queries").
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
    internal static partial Regex DrawingKey();

    /// <summary>A record's handle, as the library writes it (D32): upper-case hex without leading zeros, at most 64 bits.</summary>
    [GeneratedRegex(@"^[1-9A-F][0-9A-F]{0,15}$")]
    internal static partial Regex Handle();

    /// <summary>A cell's name (D33): <c>{owner}:{level}:{ix}:{iy}</c> for a tree node, <c>pack:{n}</c> for a pack.</summary>
    [GeneratedRegex(@"^(?:[1-9A-F][0-9A-F]{0,15}:-?[0-9]{1,4}:-?[0-9]{1,16}:-?[0-9]{1,16}|pack:[0-9]{1,9})$")]
    internal static partial Regex CellName();

    /// <summary>A raster's name (§5.16): its tree node's, <c>{owner}:{level}:{ix}:{iy}</c>; a pack has none.</summary>
    [GeneratedRegex(@"^[1-9A-F][0-9A-F]{0,15}:-?[0-9]{1,4}:-?[0-9]{1,16}:-?[0-9]{1,16}$")]
    internal static partial Regex RasterName();

    /// <summary>A content generation: <see cref="DrawingContent.EmptyGeneration"/>, or an import's 16 hex digits.</summary>
    [GeneratedRegex(@"^(?:0|[0-9a-f]{16})$")]
    internal static partial Regex GenerationName();

    /// <summary>A coordinate reference system as an EPSG code (D6).</summary>
    [GeneratedRegex(@"^EPSG:[0-9]{4,6}$")]
    private static partial Regex EpsgCode();

    /// <summary>Depth 1 gives up to 16 chunks, 3 up to 4,096.</summary>
    internal const int MaxChunkDepth = 3;

    /// <summary>The chunk size a whole head aims for: a save rewrites each chunk it touches, so small chunks keep saves fast (S3).</summary>
    private const long TargetChunkBytes = 64 * 1024;

    /// <summary>The shallowest depth whose chunks average at most <see cref="TargetChunkBytes"/>.</summary>
    internal static int DepthFor(long bytes)
    {
        var depth = 1;
        while (depth < MaxChunkDepth && bytes / (1L << (4 * depth)) > TargetChunkBytes) depth++;
        return depth;
    }

    /// <summary>
    /// A head record's chunk: the first <paramref name="depth"/> hex digits of a 32-bit hash of its handle (D32). Handles
    /// count up from 1, so their own leading digits would crowd the records into a few chunks; the hash spreads them as
    /// evenly as D13's random ids did. A chunk of one depth is the union of the deeper chunks it prefixes. The browser
    /// computes the same (<c>libs/mercator/render/src/chunks.ts</c>, with a shared golden), as an upload sends the head
    /// chunked (§5.14).
    /// </summary>
    /// <remarks>
    /// FNV-1a, then MurmurHash3's finalizer: FNV-1a alone mixes the top bits of short, similar strings poorly, and the
    /// leading digits are those bits. For handles 1 to n, χ²/df over the chunks was 10.0 at depth 1 (n = 16,000), 2.1 at
    /// depth 2 (n = 600) and 1.5 at depth 3 (n = 1M); with the finalizer 1.04, 1.02 and 0.99, as random ids give.
    /// </remarks>
    internal static string ChunkKeyOf(string handle, int depth) => HashOf(handle)[..depth];

    /// <summary>The whole 32-bit hash of <see cref="ChunkKeyOf"/>, as eight hex digits.</summary>
    internal static string HashOf(string handle)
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
        return hash.ToString("x8");
    }

    internal static string DrawingId(string key) => $"Drawings/{key}";
    internal static string ContentId(string key) => $"DrawingContents/{key}";
    internal static string ChunkPrefix(string key, string generation) => $"DrawingChunks/{key}/{generation}/";
    internal static string ChunkId(string key, string generation, string chunk) => $"{ChunkPrefix(key, generation)}{chunk}";
    internal static string CellPrefix(string key, string generation) => $"DrawingCells/{key}/{generation}/";
    internal static string CellId(string key, string generation, string cell) => $"{CellPrefix(key, generation)}{cell}";
    internal static string RasterPrefix(string key, string generation) => $"DrawingRasters/{key}/{generation}/";
    internal static string RasterId(string key, string generation, string raster) => $"{RasterPrefix(key, generation)}{raster}";
    internal static string ImportId(string key, string generation) => $"DrawingImports/{key}/{generation}";
    private static string KeyOf(string drawingId) => drawingId["Drawings/".Length..];

    // ---------------------------------------------------------------- drawings

    public async Task<IResult> CreateAsync(CreateDrawingRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (request.Crs is { } crs && !EpsgCode().IsMatch(crs)) return Problem(400, "drawing.crs", "The coordinate system is an EPSG code, such as EPSG:31370.");
        if (request.VerticalDatum is { Length: > 0 } vd && !EpsgCode().IsMatch(vd)) return Problem(400, "drawing.verticalDatum", "The vertical datum is an EPSG code, such as EPSG:5710.");

        if (await DrawingQuotaRefusalAsync(userId, ct) is { } refusal)
            return Problem(409, "quota.drawings", refusal);
        // As the list withholds New and Upload past it (PRD §5.26).
        if (await StorageBytesAsync(userId, ct, fresh: true) >= Q.MaxStorageBytes)
            return StorageQuota();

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
        // The content is made by the first save or import (EmptyContent), as for a drawing Spark's New stored.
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

    /// <summary>
    /// Why <paramref name="userId"/> may not make or upload another drawing, or null: the drawing quota, then the storage
    /// quota (D29). New and Upload both make a drawing (PRD §5.26).
    /// </summary>
    public async Task<string?> NewDrawingRefusalAsync(string userId, CancellationToken ct)
        => await DrawingQuotaRefusalAsync(userId, ct)
            ?? (await StorageBytesAsync(userId, ct, fresh: true) >= Q.MaxStorageBytes ? StorageQuotaMessage : null);

    /// <summary>What the upload dialog shows of the storage quota (PRD §5.26).</summary>
    internal async Task<object> UploadArgumentsAsync(string userId, CancellationToken ct) => new
    {
        storageBytes = await StorageBytesAsync(userId, ct, fresh: true),
        maxStorageBytes = Q.MaxStorageBytes,
    };

    /// <summary>
    /// The viewer's path for a drawing: Spark's link for the type's route, <c>d/{id}</c> without a slug, in
    /// App_Data/Model/Drawing.json (PRD §5.26). <c>The_viewer_path_is_the_drawing_types_route</c> keeps the two together.
    /// </summary>
    internal static string ViewerPath(string key) => $"/d/{Uri.EscapeDataString(DrawingId(key))}";

    /// <summary>Whether <paramref name="key"/> names one of the caller's drawings.</summary>
    internal async Task<bool> IsOwnedAsync(string key, CancellationToken ct) => (await LoadOwnedAsync(key, ct)).Drawing is not null;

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

    /// <summary>
    /// The content of a drawing that is gone (also after a delete through the Spark page): its head, and every generation
    /// of its chunks, cells and rasters, an open import's included. Each cell's records and each raster's images go with
    /// its document.
    /// </summary>
    public async Task DeleteContentAsync(string drawingId, CancellationToken ct)
    {
        var key = KeyOf(drawingId);
        using (var s = store.OpenAsyncSession())
        {
            s.Advanced.Defer(new DeleteCommandData(ContentId(key), null));
            await s.SaveChangesAsync(ct);
        }
        await DeletePrefixAsync("DrawingChunks", $"DrawingChunks/{key}/", ct);
        await DeletePrefixAsync("DrawingCells", $"DrawingCells/{key}/", ct);
        await DeletePrefixAsync("DrawingRasters", $"DrawingRasters/{key}/", ct);
        await DeletePrefixAsync("DrawingImports", $"DrawingImports/{key}/", ct);
    }

    /// <summary>Every import document of the drawing: a new import replaces whatever import was open before it.</summary>
    internal Task DeleteImportsAsync(string key, CancellationToken ct) => DeletePrefixAsync("DrawingImports", $"DrawingImports/{key}/", ct);

    /// <summary>One generation's chunks, cells and rasters: an old one after a commit, or an import that was given up.</summary>
    internal async Task DeleteGenerationAsync(string key, string generation, CancellationToken ct)
    {
        await DeletePrefixAsync("DrawingChunks", ChunkPrefix(key, generation), ct);
        await DeletePrefixAsync("DrawingCells", CellPrefix(key, generation), ct);
        await DeletePrefixAsync("DrawingRasters", RasterPrefix(key, generation), ct);
    }

    /// <summary>
    /// Every generation of a drawing's cells and chunks but <paramref name="keep"/>'s and <paramref name="open"/>'s: an
    /// abandoned import's, or an old one a crash left behind between a commit and its cleanup.
    /// </summary>
    internal async Task DeleteOtherGenerationsAsync(string key, string keep, string? open, CancellationToken ct)
    {
        var stale = new HashSet<string>(StringComparer.Ordinal);
        using (var s = store.OpenAsyncSession())
        {
            await using (var cells = await s.Advanced.StreamAsync<DrawingCell>($"DrawingCells/{key}/", token: ct))
            {
                while (await cells.MoveNextAsync()) stale.Add(cells.Current.Document.Generation);
            }
            await using (var chunks = await s.Advanced.StreamAsync<DrawingChunk>($"DrawingChunks/{key}/", token: ct))
            {
                while (await chunks.MoveNextAsync()) stale.Add(chunks.Current.Document.Generation);
            }
            await using (var rasters = await s.Advanced.StreamAsync<DrawingRaster>($"DrawingRasters/{key}/", token: ct))
            {
                while (await rasters.MoveNextAsync()) stale.Add(rasters.Current.Document.Generation);
            }
        }
        stale.Remove(keep);
        if (open is not null) stale.Remove(open);
        foreach (var generation in stale) await DeleteGenerationAsync(key, generation, ct);
    }

    /// <summary>Deletes every document of <paramref name="collection"/> whose id starts with <paramref name="prefix"/>, its attachments with it.</summary>
    private async Task DeletePrefixAsync(string collection, string prefix, CancellationToken ct)
    {
        var operation = await store.Operations.SendAsync(new DeleteByQueryOperation(new IndexQuery
        {
            Query = $"from {RqlIdentifier.Collection(collection)} where startsWith(id(), $prefix)",
            QueryParameters = new Parameters { ["prefix"] = prefix },
        }), token: ct);
        await operation.WaitForCompletionAsync(TimeSpan.FromMinutes(10));
    }

    // ---------------------------------------------------------------- content

    /// <summary>
    /// The drawing with its head and its index (D33), written as it streams from the database: the head's members and
    /// chunks, then each cell's line. The cells' records are fetched one cell at a time (<see cref="GetCellAsync"/>). The
    /// head is read first and the rest after it, so a save in between leaves the editor at an older version than what it
    /// read: its next save answers 409 and it reloads. The reverse order could hide a lost update.
    /// </summary>
    public async Task<IResult> GetAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        var content = await session.LoadAsync<DrawingContent>(ContentId(key), ct) ?? EmptyContent(drawing, key);
        var storage = await StorageBytesAsync(drawing.CreatedBy!, ct);
        return new DrawingContentResult(store, key, drawing, content, Usage(drawing, storage));
    }

    /// <summary>
    /// A cell's records as stored: one <c>[handle, record]</c> per line, gzip'd, sent with <c>Content-Encoding: gzip</c> so
    /// the browser inflates it. The ETag is the generation and the cell's version, which a cache keeps it by (S17).
    /// </summary>
    public async Task<IResult> GetCellAsync(string key, string generation, string cell, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (!GenerationName().IsMatch(generation) || !CellName().IsMatch(cell)) return TypedResults.NotFound();
        var id = CellId(key, generation, cell);
        var stored = await session.LoadAsync<DrawingCell>(id, ct);
        if (stored is null) return TypedResults.NotFound();
        return new CellRecordsResult(store, id, $"\"{generation}.{stored.Version}\"");
    }

    /// <summary>
    /// One of a raster's images as stored (§5.16): <c>colour</c> or <c>layer</c>, in its type, with an ETag of the
    /// generation and the raster's version, which a cache keeps it by (S17).
    /// </summary>
    public async Task<IResult> GetRasterAsync(string key, string generation, string raster, string image, CancellationToken ct)
    {
        var (drawing, error) = await LoadOwnedAsync(key, ct);
        if (drawing is null) return error!;
        if (!GenerationName().IsMatch(generation) || !RasterName().IsMatch(raster)) return TypedResults.NotFound();
        if (image is not (DrawingRaster.ColourAttachment or DrawingRaster.LayerAttachment)) return TypedResults.NotFound();
        var id = RasterId(key, generation, raster);
        var stored = await session.LoadAsync<DrawingRaster>(id, ct);
        if (stored is null) return TypedResults.NotFound();
        return new RasterImageResult(store, id, image, stored.Type, $"\"{generation}.{stored.Version}\"");
    }

    /// <summary>
    /// Applies the editor's operations since <see cref="ApplyOpsRequest.Version"/> (D12, D13, D33). A head record's chunk
    /// and a cell's records are read, merged without parsing the records they leave alone, and written in one transaction
    /// with optimistic concurrency: every save changes the content document, so two saves of the same version cannot both
    /// commit. A head chunk that outgrows <see cref="MercatorQuotas.ChunkSplitBytes"/> splits the head's chunks one level
    /// deeper in the same transaction.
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
        var states = request.Cells ?? [];
        if (ops.Count == 0) return Problem(400, "ops.empty", "No changes to apply.");
        if (ops.Count > Q.MaxOpsPerSave) return Problem(400, "ops.large", $"At most {Q.MaxOpsPerSave} changes in one save.");
        foreach (var op in ops)
        {
            if (Validate(op) is { } invalid) return invalid;
        }
        foreach (var state in states)
        {
            if (Validate(state) is { } invalid) return invalid;
        }
        if (request.EntityCount is < 0) return Problem(400, "content.entityCount", "The entity count is a number of entities.");

        var otherDrawings = await StorageBytesAsync(drawing.CreatedBy!, ct) - drawing.ContentBytes;
        var streams = new List<Stream>();
        try
        {
            using var s = store.OpenAsyncSession();
            s.Advanced.OptimisticConcurrencyMode = OptimisticConcurrencyMode.Writes;
            var content = await s.LoadAsync<DrawingContent>(ContentId(key), ct) ?? await StoreEmptyContentAsync(s, drawing, key, ct);
            if (content.Version != request.Version) return VersionConflict(content.Version);
            var version = content.Version + 1;

            var headBefore = content.Head.Length;
            if (ops.LastOrDefault(o => o.Op == "head") is { Value: { } head }) content.Head = head.GetRawText();
            content.Bytes += content.Head.Length - headBefore;

            // The last operation on a record wins; null deletes it.
            var headChanges = new Dictionary<string, Dictionary<string, JsonElement?>>(StringComparer.Ordinal);
            var cellChanges = new Dictionary<string, Dictionary<string, JsonElement?>>(StringComparer.Ordinal);
            foreach (var op in ops.Where(o => o.Op is "upsert" or "delete"))
            {
                var (changes, group) = op.Cell is { } cell ? (cellChanges, cell) : (headChanges, ChunkKeyOf(op.Handle!, content.ChunkDepth));
                if (!changes.TryGetValue(group, out var groupChanges)) changes[group] = groupChanges = [];
                groupChanges[op.Handle!] = op.Op == "upsert" ? op.Value : null;
            }

            if (headChanges.Count > 0) await SaveHeadRecordsAsync(s, key, content, headChanges, ct);
            if ((cellChanges.Count > 0 || states.Count > 0)
                && await SaveCellsAsync(s, key, content, cellChanges, states, version, streams, ct) is { } refused)
                return refused;

            if (otherDrawings + content.Bytes > Q.MaxStorageBytes) return StorageQuota();
            content.Version = version;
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

            channels.Publish(key, content.Version, request.Origin, JsonSerializer.Serialize(ops.Select(o => new { op = o.Op, handle = o.Handle, cell = o.Cell, value = o.Value })));
            return TypedResults.Ok(new { version = content.Version, usage = Usage(drawing, otherDrawings + content.Bytes) });
        }
        finally
        {
            foreach (var stream in streams) await stream.DisposeAsync();
        }
    }

    /// <summary>The head records a save changes, chunk by chunk, splitting the chunks deeper when one outgrows the split size.</summary>
    private async Task SaveHeadRecordsAsync(IAsyncDocumentSession s, string key, DrawingContent content, Dictionary<string, Dictionary<string, JsonElement?>> changes, CancellationToken ct)
    {
        var generation = content.Generation;
        var stored = await s.LoadAsync<DrawingChunk>(changes.Keys.Select(k => ChunkId(key, generation, k)), ct);
        var merged = changes.ToDictionary(c => c.Key, c => Merge(stored[ChunkId(key, generation, c.Key)]?.Json, c.Value));

        if (content.ChunkDepth < MaxChunkDepth && merged.Values.Any(m => m.Json.Length > Q.ChunkSplitBytes))
        {
            await SplitDeeperAsync(s, key, content, merged, ct);
            return;
        }
        // The totals move by what each touched chunk gained or lost; the others are not read.
        foreach (var (chunkKey, chunk) in merged)
        {
            var existing = stored[ChunkId(key, generation, chunkKey)];
            content.HeadRecords += chunk.Count - (existing?.Count ?? 0);
            content.Bytes += (chunk.Count == 0 ? 0 : chunk.Json.Length) - (existing?.Json.Length ?? 0);
            if (chunk.Count == 0)
            {
                if (existing is not null) s.Delete(existing);
            }
            else if (existing is null)
            {
                var id = ChunkId(key, generation, chunkKey);
                await s.StoreAsync(new DrawingChunk { Id = id, DrawingId = content.DrawingId, Generation = generation, Key = chunkKey, Count = chunk.Count, Json = chunk.Json }, id, ct);
            }
            else
            {
                existing.Count = chunk.Count;
                existing.Json = chunk.Json;
            }
        }
    }

    /// <summary>
    /// Moves every head record one level deeper, or more, until each chunk is under the split size or the depth is the
    /// deepest, and recounts the totals: the chunks this save changed come from <paramref name="merged"/>, the others from
    /// the database. Only a depth of 1 or 2 splits, so this reads at most 256 chunks.
    /// </summary>
    private async Task SplitDeeperAsync(IAsyncDocumentSession s, string key, DrawingContent content, Dictionary<string, (string Json, long Count)> merged, CancellationToken ct)
    {
        var generation = content.Generation;
        var current = (await s.Advanced.LoadStartingWithAsync<DrawingChunk>(ChunkPrefix(key, generation), pageSize: 4096, token: ct))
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

            // The keys of different depths differ in length, so no new chunk reuses an old chunk's id.
            foreach (var old in current)
                s.Advanced.Defer(new DeleteCommandData(old.Id!, null));
            foreach (var (chunkKey, chunk) in chunks)
                s.Advanced.Defer(new PutCommandData(ChunkId(key, generation, chunkKey), null, ChunkDocument(content.DrawingId, generation, chunkKey, chunk.Json, chunk.Count)));
            content.ChunkDepth = depth;
            content.HeadRecords = chunks.Values.Sum(c => c.Count);
            content.Bytes += chunks.Values.Sum(c => (long)c.Json.Length) - current.Sum(c => (long)c.Json.Length);
        }
        finally
        {
            foreach (var document in documents) document.Dispose();
        }
    }

    /// <summary>
    /// The cells a save touches (D33, saves by cell): each one's records merged as they stream and gzip'd again, its
    /// version raised, and its entity count and box as the editor states them. A cell left with no records goes; a cell
    /// an operation names that doesn't exist yet is made. The gzip'd streams stay open until the transaction is saved.
    /// </summary>
    private async Task<IResult?> SaveCellsAsync(IAsyncDocumentSession s, string key, DrawingContent content, Dictionary<string, Dictionary<string, JsonElement?>> changes,
        List<DrawingCellState> states, long version, List<Stream> streams, CancellationToken ct)
    {
        var names = changes.Keys.Concat(states.Select(state => state.Cell!)).Distinct(StringComparer.Ordinal).ToList();
        var ids = names.ToDictionary(name => name, name => CellId(key, content.Generation, name), StringComparer.Ordinal);
        var loaded = await s.LoadAsync<DrawingCell>(ids.Values, ct);
        var cells = ids.ToDictionary(pair => pair.Key, pair => loaded.GetValueOrDefault(pair.Value), StringComparer.Ordinal);
        var gone = new HashSet<string>(StringComparer.Ordinal);

        foreach (var (name, cellChanges) in changes)
        {
            var id = ids[name];
            var cell = cells[name];
            MemoryStream gzip;
            long records, bytes;
            try
            {
                if (cell is null)
                {
                    (gzip, records, bytes) = await CellRecords.MergeAsync(null, cellChanges, Q.MaxCellBytes, ct);
                }
                else
                {
                    // Outside the session, so a save that touches many cells stays within its request budget.
                    using var attachment = await store.Operations.SendAsync(new GetAttachmentOperation(id, DrawingCell.RecordsAttachment, AttachmentType.Document, null), token: ct);
                    (gzip, records, bytes) = await CellRecords.MergeAsync(attachment?.Stream, cellChanges, Q.MaxCellBytes, ct);
                }
            }
            catch (CellRecords.InvalidCellException invalid)
            {
                return Problem(413, "content.cell", invalid.Message);
            }
            streams.Add(gzip);

            if (records == 0)
            {
                if (cell is not null)
                {
                    s.Delete(cell);
                    content.Cells--;
                    content.Bytes -= cell.GzipBytes;
                }
                gone.Add(name);
                continue;
            }
            if (cell is null)
            {
                cell = new DrawingCell { Id = id, DrawingId = content.DrawingId, Generation = content.Generation, Cell = name };
                await s.StoreAsync(cell, id, ct);
                cells[name] = cell;
                content.Cells++;
            }
            else
            {
                content.Bytes -= cell.GzipBytes;
            }
            cell.Records = records;
            cell.Bytes = bytes;
            cell.GzipBytes = gzip.Length;
            cell.Version = version;
            content.Bytes += cell.GzipBytes;
            s.Advanced.Attachments.Store(id, DrawingCell.RecordsAttachment, gzip, "application/gzip");
        }

        foreach (var state in states)
        {
            if (gone.Contains(state.Cell!)) continue;
            if (cells[state.Cell!] is not { } cell) return Problem(400, "cells.unknown", $"The drawing has no cell {state.Cell}.");
            if (state.Entities is { } entities) cell.Entities = entities;
            if (state.Primitives is { } primitives) cell.Primitives = primitives;
            if (state.Box is { } box) cell.Box = box.Length == 0 ? null : box;
            cell.Version = version;
        }
        return null;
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

    internal static DynamicJsonValue ChunkDocument(string drawingId, string generation, string chunkKey, string json, long count) => new()
    {
        [nameof(DrawingChunk.DrawingId)] = drawingId,
        [nameof(DrawingChunk.Generation)] = generation,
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
        if (op.Cell is { } cell && !CellName().IsMatch(cell)) return Problem(400, "ops.cell", "A cell is named {owner}:{level}:{ix}:{iy} or pack:{n}.");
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

    private IResult? Validate(DrawingCellState state)
    {
        if (state.Cell is null || !CellName().IsMatch(state.Cell)) return Problem(400, "cells.cell", "A cell is named {owner}:{level}:{ix}:{iy} or pack:{n}.");
        if (state.Entities is < 0) return Problem(400, "cells.entities", "A cell's entity count is a number of entities.");
        if (state.Primitives is < 0) return Problem(400, "cells.primitives", "A cell's primitives are a count.");
        if (state.Box is { Length: > 0 } box && !IsBox(box)) return Problem(400, "cells.box", "A cell's box is [minX, minY, maxX, maxY], or empty.");
        return null;
    }

    /// <summary>Four finite numbers, each minimum at most its maximum.</summary>
    internal static bool IsBox(double[] box)
        => box.Length == 4 && box.All(double.IsFinite) && box[0] <= box[2] && box[1] <= box[3];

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

    private async Task<long> CurrentVersionAsync(string key, CancellationToken ct)
    {
        using var fresh = store.OpenAsyncSession();
        return (await fresh.LoadAsync<DrawingContent>(ContentId(key), ct))?.Version ?? 1;
    }

    /// <summary>
    /// The content of a drawing nothing has saved or imported yet: version 1, the empty generation and an empty head. A
    /// drawing is made without one (this API's create, Spark's New); its first save or import stores it.
    /// </summary>
    internal static DrawingContent EmptyContent(Drawing drawing, string key) => new() { Id = ContentId(key), DrawingId = drawing.Id!, Version = 1, Bytes = 2 };

    /// <summary>
    /// Stores <see cref="EmptyContent"/> in <paramref name="s"/> for the save to fill. Under the session's optimistic
    /// concurrency it is stored as new, so two first saves at once conflict (409) instead of one overwriting the other.
    /// </summary>
    internal static async Task<DrawingContent> StoreEmptyContentAsync(IAsyncDocumentSession s, Drawing drawing, string key, CancellationToken ct)
    {
        var content = EmptyContent(drawing, key);
        await s.StoreAsync(content, content.Id, ct);
        return content;
    }

    /// <summary>
    /// What <paramref name="ownerId"/>'s drawings store. <paramref name="fresh"/> waits for the index, so a save a moment
    /// ago counts; a quota's refusal asks for it, as the drawing count does.
    /// </summary>
    internal async Task<long> StorageBytesAsync(string ownerId, CancellationToken ct, bool fresh = false)
    {
        var query = session.Query<Drawing>();
        if (fresh) query = query.Customize(x => x.WaitForNonStaleResults());
        return (await query.Where(d => d.CreatedBy == ownerId).Select(d => d.ContentBytes).ToListAsync(ct)).Sum();
    }

    internal void Touch(Drawing drawing)
    {
        drawing.ModifiedAt = DateTimeOffset.UtcNow;
        drawing.ModifiedBy = access.UserId;
    }

    private static string CleanName(string? name)
        => string.IsNullOrWhiteSpace(name) ? "Untitled" : name.Trim()[..Math.Min(name.Trim().Length, 200)];

    internal object Usage(Drawing drawing, long storageBytes) => new
    {
        entityCount = drawing.EntityCount,
        contentBytes = drawing.ContentBytes,
        storageBytes,
        maxStorageBytes = Q.MaxStorageBytes,
        maxDrawings = Q.MaxDrawings,
        maxOpsPerSave = Q.MaxOpsPerSave,
    };

    internal static IResult VersionConflict(long current)
        => TypedResults.Json(new { code = "content.version", message = "The drawing changed elsewhere (another tab?). Reload to continue.", version = current }, statusCode: 409);

    internal static IResult Problem(int status, string code, string message)
        => TypedResults.Json(new { code, message }, statusCode: status);

    internal string StorageQuotaMessage => $"Your drawings may use at most {Q.MaxStorageBytes / (1024 * 1024)} MB together. Delete something first.";

    internal IResult StorageQuota() => Problem(413, "quota.storage", StorageQuotaMessage);
}

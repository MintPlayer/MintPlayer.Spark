using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// An import as an upload session (D33, D34, §5.14, §5.15): the target is the drawing's key, a part is a head chunk
/// (<c>chunk:{key}</c>, its JSON object), a cell (<c>cell:{name}</c>, its gzip'd lines) or a raster (<c>raster:{name}</c>,
/// its colour and layer images back to back, §5.16), and the commit makes the
/// session's generation the drawing's content in one write. The parts are stored under the session's generation, which
/// no load reads until the commit names it.
/// </summary>
public sealed partial class DrawingUploadHandler : ISparkUploadSessionHandler
{
    public const string DrawingKind = "mercator.drawing";

    [GeneratedRegex("^[0-9a-f]{1,3}$")]
    private static partial Regex ChunkKey();

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkEntityFiles entityFiles;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingChannels channels;
    [Inject] private readonly DrawingLeases leases;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    /// <summary>
    /// A raster part's most: two 256-pixel images, 256 KB each as raw RGBA, which a lossless encoding does not double.
    /// </summary>
    internal const long MaxRasterBytes = 1024 * 1024;

    private readonly List<PendingCell> cells = [];
    private readonly List<PendingChunk> chunks = [];
    private readonly List<PendingRaster> rasters = [];

    private sealed record PendingCell(string Name, MemoryStream Gzip, long Records, long Bytes, long Entities, long Primitives, double[]? Box);

    private sealed record PendingChunk(string Key, string Json, long Count);

    private sealed record PendingRaster(string Name, byte[] Colour, byte[] Layer, long Count, string Type);

    private sealed record CellMeta(long? Entities, long? Primitives, double[]? Box);

    private sealed record RasterMeta(long? Count, long? ColourBytes, string? Type);

    private sealed record OpenData(long? BaseVersion);

    private MercatorQuotas Q => quotas.Value;

    public string Kind => DrawingKind;

    /// <summary>
    /// Opens an import of the caller's drawing at <c>baseVersion</c>: a new generation, its <see cref="DrawingImport"/>,
    /// and every generation but the current one deleted (an import given up, or a crash's leftovers).
    /// </summary>
    public async Task<SparkUploadResult> OpenAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        var key = upload.Target;
        if (!DrawingService.DrawingKey().IsMatch(key)) return Missing();
        var drawing = await access.LoadEditableAsync(key, upload.UserId, cancellationToken);
        if (drawing is null) return Missing();
        var request = data.ValueKind == JsonValueKind.Object ? data.Deserialize<OpenData>(JsonSerializerOptions.Web) : null;
        if (request?.BaseVersion is not { } baseVersion) return SparkUploadResult.Refused(400, "import.baseVersion", "An import names the version it replaces.");

        var content = await session.LoadAsync<DrawingContent>(DrawingService.ContentId(key), cancellationToken) ?? DrawingService.EmptyContent(drawing, key);
        if (content.Version != baseVersion) return Conflict(content.Version);

        var generation = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8));
        await drawings.DeleteImportsAsync(key, cancellationToken);
        await drawings.DeleteOtherGenerationsAsync(key, content.Generation, null, cancellationToken);
        var import = new DrawingImport
        {
            Id = DrawingService.ImportId(key, generation),
            DrawingId = drawing.Id!,
            Generation = generation,
            OwnerId = upload.UserId,
            BaseVersion = baseVersion,
            CreatedAt = DateTimeOffset.UtcNow,
        };
        await session.StoreAsync(import, import.Id, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return SparkUploadResult.Success(new { generation }, state: generation);
    }

    /// <summary>Checks a part and keeps it for the flush: a chunk's records each hash into it, a cell's lines are records.</summary>
    public async Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo upload, SparkUploadPart part, CancellationToken cancellationToken)
    {
        if (part.Name.StartsWith("chunk:", StringComparison.Ordinal))
        {
            var chunkKey = part.Name["chunk:".Length..];
            if (!ChunkKey().IsMatch(chunkKey)) return Invalid("A chunk is named chunk:{1 to 3 hex digits}.");
            using var reader = new StreamReader(part.Content);
            var json = await reader.ReadToEndAsync(cancellationToken);
            long count = 0;
            try
            {
                using var document = JsonDocument.Parse(json);
                if (document.RootElement.ValueKind != JsonValueKind.Object) return Invalid("A chunk is a JSON object of records by handle.");
                foreach (var record in document.RootElement.EnumerateObject())
                {
                    if (!DrawingService.Handle().IsMatch(record.Name) || DrawingService.ChunkKeyOf(record.Name, chunkKey.Length) != chunkKey)
                        return Invalid($"The record {record.Name} is not in chunk {chunkKey}.");
                    if (record.Value.ValueKind != JsonValueKind.Object) return Invalid("A record is a JSON object.");
                    count++;
                }
            }
            catch (JsonException)
            {
                return Invalid("A chunk is a JSON object of records by handle.");
            }
            chunks.Add(new PendingChunk(chunkKey, json, count));
            return null;
        }

        if (part.Name.StartsWith("cell:", StringComparison.Ordinal))
        {
            var name = part.Name["cell:".Length..];
            if (!DrawingService.CellName().IsMatch(name)) return Invalid("A cell is named cell:{owner}:{level}:{ix}:{iy} or cell:pack:{n}.");
            var meta = part.Meta is { ValueKind: JsonValueKind.Object } m ? m.Deserialize<CellMeta>(JsonSerializerOptions.Web) : null;
            if (meta?.Entities is not { } entities || entities < 0) return Invalid("A cell's meta states its entities.");
            if (meta.Primitives is not { } primitives || primitives < 0) return Invalid("A cell's meta states its primitives.");
            if (meta.Box is { Length: > 0 } box && !DrawingService.IsBox(box)) return Invalid("A cell's box is [minX, minY, maxX, maxY], or empty.");

            var gzip = new MemoryStream(checked((int)part.Size));
            await part.Content.CopyToAsync(gzip, cancellationToken);
            if (!CellRecords.IsGzip(gzip.GetBuffer().AsSpan(0, (int)gzip.Length)))
            {
                await gzip.DisposeAsync();
                return Invalid("A cell is gzip'd.");
            }
            gzip.Position = 0;
            CellRecords.Scan scan;
            try
            {
                scan = await CellRecords.ReadAsync(gzip, Q.MaxCellBytes, null, null, cancellationToken);
            }
            catch (CellRecords.InvalidCellException invalid)
            {
                await gzip.DisposeAsync();
                return SparkUploadResult.Refused(422, "import.cell", invalid.Message);
            }
            gzip.Position = 0;
            cells.Add(new PendingCell(name, gzip, scan.Records, scan.Bytes, entities, primitives, meta.Box is { Length: > 0 } ? meta.Box : null));
            return null;
        }

        if (part.Name.StartsWith("raster:", StringComparison.Ordinal))
        {
            var name = part.Name["raster:".Length..];
            if (!DrawingService.RasterName().IsMatch(name)) return Invalid("A raster is named raster:{owner}:{level}:{ix}:{iy}.");
            var meta = part.Meta is { ValueKind: JsonValueKind.Object } m ? m.Deserialize<RasterMeta>(JsonSerializerOptions.Web) : null;
            if (meta?.Count is not { } count || count < 0) return Invalid("A raster's meta states its count.");
            if (meta.Type is not ("image/webp" or "image/png")) return Invalid("A raster's images are image/webp or image/png.");
            if (part.Size > MaxRasterBytes) return Invalid($"A raster is at most {MaxRasterBytes} bytes.");
            if (meta.ColourBytes is not { } colourBytes || colourBytes <= 0 || colourBytes >= part.Size)
                return Invalid("A raster's meta states where its colour image ends and its layer image starts.");
            var bytes = new byte[part.Size];
            await part.Content.ReadExactlyAsync(bytes, cancellationToken);
            var colour = bytes[..(int)colourBytes];
            var layer = bytes[(int)colourBytes..];
            if (!IsImage(colour, meta.Type) || !IsImage(layer, meta.Type)) return Invalid($"A raster's images are {meta.Type}, as its meta says.");
            rasters.Add(new PendingRaster(name, colour, layer, count, meta.Type));
            return null;
        }

        return Invalid("A part is chunk:{key}, cell:{name} or raster:{name}.");
    }

    /// <summary>Whether the bytes start as an image of the type does: a WebP's RIFF header, a PNG's signature. Nothing decodes them here.</summary>
    internal static bool IsImage(ReadOnlySpan<byte> bytes, string type) => type switch
    {
        "image/webp" => bytes.Length >= 12 && bytes[..4].SequenceEqual("RIFF"u8) && bytes[8..12].SequenceEqual("WEBP"u8),
        "image/png" => bytes.Length >= 8 && bytes[..8].SequenceEqual((ReadOnlySpan<byte>)[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        _ => false,
    };

    /// <summary>
    /// Stores the batch's parts in one transaction. Bytes are counted against what each part replaces, so a retried batch
    /// counts once; the import's running total moves by a patch, so batches in flight never lose each other's counts.
    /// </summary>
    public async Task<SparkUploadResult?> FlushAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
    {
        try
        {
            if (cells.Count == 0 && chunks.Count == 0 && rasters.Count == 0) return null;
            var key = upload.Target;
            var generation = upload.State!;
            var importId = DrawingService.ImportId(key, generation);
            // Read apart from the request's session: its totals move by patches, never by storing a tracked copy.
            DrawingImport? import;
            using (var read = store.OpenSession())
                import = await read.LoadAsync<DrawingImport>(importId, cancellationToken);
            var drawing = await session.LoadAsync<Drawing>(DrawingService.DrawingId(key), cancellationToken);
            if (import is null || drawing is null) return Gone();

            var depth = import.ChunkDepth;
            foreach (var chunk in chunks)
            {
                if (depth == 0) depth = chunk.Key.Length;
                if (chunk.Key.Length != depth) return Invalid("All of an import's chunks have one depth.");
            }

            var cellIds = cells.Select(c => DrawingService.CellId(key, generation, c.Name)).ToList();
            var chunkIds = chunks.Select(c => DrawingService.ChunkId(key, generation, c.Key)).ToList();
            var rasterIds = rasters.Select(r => DrawingService.RasterId(key, generation, r.Name)).ToList();
            var existingCells = await session.LoadAsync<DrawingCell>(cellIds, cancellationToken);
            var existingChunks = await session.LoadAsync<DrawingChunk>(chunkIds, cancellationToken);
            var existingRasters = await session.LoadAsync<DrawingRaster>(rasterIds, cancellationToken);
            var delta = cells.Sum(c => c.Gzip.Length) - existingCells.Values.Sum(c => c?.GzipBytes ?? 0)
                + chunks.Sum(c => (long)c.Json.Length) - existingChunks.Values.Sum(c => (long?)c?.Json.Length ?? 0)
                + rasters.Sum(r => (long)r.Colour.Length + r.Layer.Length) - existingRasters.Values.Sum(r => r is null ? 0 : r.ColourBytes + r.LayerBytes);

            // Approximate while batches are in flight (each sees the others' totals only once stored); the commit is exact.
            var storage = await drawings.StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, cancellationToken);
            if (delta > 0 && await drawings.RoomRefusalAsync(MercatorAccess.StorageOwnerOf(drawing)!, storage + import.Bytes + delta, delta, cancellationToken) is { } room) return Refused(room);

            for (var i = 0; i < cells.Count; i++)
            {
                var pending = cells[i];
                var cell = existingCells[cellIds[i]];
                if (cell is null)
                {
                    cell = new DrawingCell { Id = cellIds[i], DrawingId = drawing.Id!, Generation = generation, Cell = pending.Name };
                    await session.StoreAsync(cell, cell.Id, cancellationToken);
                }
                cell.Entities = pending.Entities;
                cell.Primitives = pending.Primitives;
                cell.Records = pending.Records;
                cell.Bytes = pending.Bytes;
                cell.GzipBytes = pending.Gzip.Length;
                cell.Box = pending.Box;
                cell.Version = 0;
                await entityFiles.StoreAsync(session, cell.Id!, DrawingCell.RecordsAttachment, pending.Gzip, "application/gzip", cancellationToken);
            }
            for (var i = 0; i < chunks.Count; i++)
            {
                var pending = chunks[i];
                var chunk = existingChunks[chunkIds[i]];
                if (chunk is null)
                {
                    chunk = new DrawingChunk { Id = chunkIds[i], DrawingId = drawing.Id!, Generation = generation, Key = pending.Key };
                    await session.StoreAsync(chunk, chunk.Id, cancellationToken);
                }
                chunk.Count = pending.Count;
                chunk.Json = pending.Json;
            }
            for (var i = 0; i < rasters.Count; i++)
            {
                var pending = rasters[i];
                var raster = existingRasters[rasterIds[i]];
                if (raster is null)
                {
                    raster = new DrawingRaster { Id = rasterIds[i], DrawingId = drawing.Id!, Generation = generation, Raster = pending.Name };
                    await session.StoreAsync(raster, raster.Id, cancellationToken);
                }
                raster.Count = pending.Count;
                raster.Type = pending.Type;
                raster.ColourBytes = pending.Colour.Length;
                raster.LayerBytes = pending.Layer.Length;
                raster.Version = 0;
                await entityFiles.StoreAsync(session, raster.Id!, DrawingRaster.ColourAttachment, new MemoryStream(pending.Colour), pending.Type, cancellationToken);
                await entityFiles.StoreAsync(session, raster.Id!, DrawingRaster.LayerAttachment, new MemoryStream(pending.Layer), pending.Type, cancellationToken);
            }
            if (delta != 0) session.PatchIncrement<DrawingImport, long>(importId, x => x.Bytes, delta);
            if (import.ChunkDepth != depth) session.PatchSet<DrawingImport, int>(importId, x => x.ChunkDepth, depth);
            await session.SaveChangesAsync(cancellationToken);
            return null;
        }
        finally
        {
            foreach (var cell in cells) await cell.Gzip.DisposeAsync();
            cells.Clear();
            chunks.Clear();
            rasters.Clear();
        }
    }

    /// <summary>
    /// Makes the generation the content (D33's swap): its parts summed exactly, the quota and the base version checked,
    /// then one guarded write of the content document. The old generation goes afterwards. A commit retried after it
    /// succeeded finds its generation current and answers the same. With `crs` the drawing was converted to that system
    /// (surveying PRD D26): the same write sets it, so the coordinates and their system never part.
    /// </summary>
    public async Task<SparkUploadResult> CommitAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        var key = upload.Target;
        var generation = upload.State!;
        var drawing = await access.LoadEditableAsync(key, upload.UserId, cancellationToken);
        if (drawing is null) return Missing();

        // The content commits apart, before the drawing's save, as the editor's operations do (DrawingService.ApplyAsync).
        using var s = store.OpenSession();
        s.OptimisticConcurrency = true;
        var content = await s.LoadAsync<DrawingContent>(DrawingService.ContentId(key), cancellationToken);
        if (content?.Generation == generation) return await CommittedAsync(drawing, content, await drawings.StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, cancellationToken), cancellationToken);
        var import = await s.LoadAsync<DrawingImport>(DrawingService.ImportId(key, generation), cancellationToken);
        if (import is null) return Gone();
        content ??= await DrawingService.StoreEmptyContentAsync(s, drawing, key, cancellationToken);
        if (content.Version != import.BaseVersion) return Conflict(content.Version);
        if (!data.TryGetProperty("head", out var head) || head.ValueKind != JsonValueKind.Object)
            return Invalid("A commit carries the head's own members as an object.");
        string? crs = null;
        if (data.TryGetProperty("crs", out var system))
        {
            crs = system.ValueKind == JsonValueKind.String ? system.GetString() : "";
            if (!DrawingService.EpsgCode().IsMatch(crs!)) return Invalid("The coordinate system is an EPSG code, such as EPSG:31370.");
        }

        // The parts, summed exactly: they stream without their files.
        long headRecords = 0, chunkBytes = 0, cellCount = 0, cellBytes = 0, entities = 0, rasterCount = 0, rasterBytes = 0;
        await foreach (var row in s.StreamStartingWithAsync<DrawingChunk>(DrawingService.ChunkPrefix(key, generation), cancellationToken))
        {
            var chunk = row.Document;
            if (chunk.Key.Length != Math.Max(1, import.ChunkDepth)) return Invalid("All of an import's chunks have one depth.");
            headRecords += chunk.Count;
            chunkBytes += chunk.Json.Length;
        }
        await foreach (var row in s.StreamStartingWithAsync<DrawingCell>(DrawingService.CellPrefix(key, generation), cancellationToken))
        {
            var cell = row.Document;
            cellCount++;
            cellBytes += cell.GzipBytes;
            entities += cell.Entities;
        }
        await foreach (var row in s.StreamStartingWithAsync<DrawingRaster>(DrawingService.RasterPrefix(key, generation), cancellationToken))
        {
            var raster = row.Document;
            rasterCount++;
            rasterBytes += raster.ColourBytes + raster.LayerBytes;
        }

        var headJson = head.GetRawText();
        var bytes = headJson.Length + chunkBytes + cellBytes + rasterBytes;
        var others = await drawings.StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, cancellationToken) - drawing.ContentBytes;
        if (await drawings.RoomRefusalAsync(MercatorAccess.StorageOwnerOf(drawing)!, others + bytes, 0, cancellationToken) is { } room) return Refused(room);

        var old = content.Generation;
        content.Generation = generation;
        content.Version++;
        content.ChunkDepth = Math.Max(1, import.ChunkDepth);
        content.Head = headJson;
        content.HeadRecords = headRecords;
        content.Cells = cellCount;
        content.Rasters = rasterCount;
        content.Bytes = bytes;
        if (crs is not null && await s.LoadAsync<Drawing>(drawing.Id!, cancellationToken) is { } converted) converted.Crs = crs;
        s.Delete(import);
        try
        {
            await s.SaveChangesAsync(cancellationToken);
        }
        catch (SparkStoreConcurrencyException)
        {
            // A fresh session after a lost write: the winner's content, not the copy the losing session holds.
            using var fresh = store.OpenSession();
            var current = await fresh.LoadAsync<DrawingContent>(DrawingService.ContentId(key), cancellationToken);
            if (current?.Generation == generation) return await CommittedAsync(drawing, current, others + current.Bytes, cancellationToken);
            return Conflict(current?.Version ?? content.Version - 1);
        }

        if (crs is not null && (drawing = await drawings.ReloadAsync(drawing, cancellationToken)) is null) return Missing();
        drawing.EntityCount = entities;
        drawing.ContentBytes = bytes;
        drawings.Touch(drawing, entities: true);
        await session.SaveChangesAsync(cancellationToken);
        if (old != generation) await drawings.DeleteGenerationAsync(key, old, cancellationToken);
        // The content is another generation: every tab of this drawing opens it again, as after a restored snapshot
        // (docs/mercator_library_update_PRD.md S5). A tab that went on with the records it has would save them into it.
        leases.Replaced(key);
        channels.PublishRestored(key, content.Version, drawing.Crs);
        return await CommittedAsync(drawing, content, others + bytes, cancellationToken);
    }

    /// <summary>
    /// Drops the generation's parts and its <see cref="DrawingImport"/>, unless the generation is the content's: a commit
    /// that succeeded before its session could record it is never undone.
    /// </summary>
    public async Task AbortAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
    {
        if (upload.State is not { } generation) return;
        var key = upload.Target;
        // Its own unit of work: an abort commits its cleanup by itself, and the request session never tracks the content.
        using (var s = store.OpenSession())
        {
            var content = await s.LoadAsync<DrawingContent>(DrawingService.ContentId(key), cancellationToken);
            if (content?.Generation == generation) return;
            s.Delete(typeof(DrawingImport), DrawingService.ImportId(key, generation));
            await s.SaveChangesAsync(cancellationToken);
        }
        await drawings.DeleteGenerationAsync(key, generation, cancellationToken);
    }

    private async Task<SparkUploadResult> CommittedAsync(Drawing drawing, DrawingContent content, long storage, CancellationToken cancellationToken)
    {
        var max = await drawings.ShownMaxStorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, storage, cancellationToken);
        return SparkUploadResult.Success(new { version = content.Version, generation = content.Generation, usage = drawings.Usage(drawing, storage, max) });
    }

    private static SparkUploadResult Refused(MercatorRefusal refusal) => SparkUploadResult.Refused(refusal.Status, refusal.Code, refusal.English);

    private static SparkUploadResult Missing() => SparkUploadResult.Refused(404, "drawing.missing", "The drawing does not exist.");

    private static SparkUploadResult Gone() => SparkUploadResult.Refused(404, "import.gone", "The import is gone: it was committed, replaced or given up.");

    private static SparkUploadResult Conflict(long version)
        => SparkUploadResult.Refused(409, "content.version", $"The drawing changed elsewhere (now version {version}). Import it again.");

    private static SparkUploadResult Invalid(string message) => SparkUploadResult.Refused(400, "import.part", message);
}

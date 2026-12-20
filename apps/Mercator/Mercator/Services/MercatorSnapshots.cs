using System.Security.Cryptography;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// A drawing's snapshots (docs/mercator_PRD.md D35, §5.44) on the shared <c>MintPlayer.Spark.EditorHosting</c> library.
/// A snapshot is a frozen generation: its head chunks, cells and rasters copied under a generation of its own
/// (<see cref="DrawingContent.FrozenPrefix"/>) that nothing edits, and its head stored beside them as a
/// <see cref="DrawingContent"/>. RavenDB keeps an attachment once per hash, so a copied cell costs a document, not its
/// bytes again; another store's files copy the bytes (#756 M7). The reference the library keeps is the frozen
/// generation's name.
/// </summary>
/// <remarks>
/// The content's documents are read and written in sessions of their own; the request session only holds the drawing.
/// The content has no size cap (D33), so the request session never tracks it. The copy is streamed and saved
/// <see cref="Batch"/> documents at a time, spending none of the request session's 30 requests. Every write commits
/// before the drawing's save, and a failed one is undone by deleting the generation it began.
/// </remarks>
[Register(typeof(IEditorSnapshotContent), ServiceLifetime.Scoped)]
public sealed partial class MercatorSnapshotContent : IEditorSnapshotContent
{
    /// <summary>Documents per write, plus their attachment copies: two requests of the session's thirty.</summary>
    private const int Batch = 50;

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkEntityFiles entityFiles;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly DrawingChannels channels;
    [Inject] private readonly DrawingLeases leases;

    internal static string FrozenId(string key, string generation) => $"DrawingContents/{key}/{generation}";

    /// <summary>Copies the drawing's current generation into a frozen one. The page saved first, so the stored content is what the user sees.</summary>
    public async Task<EditorSnapshotCapture> CaptureAsync(string documentKey, CancellationToken cancellationToken)
    {
        var content = await ReadContentAsync(documentKey, cancellationToken);
        var frozen = DrawingContent.FrozenPrefix + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8));
        try
        {
            await CopyAsync(documentKey, content.Generation, frozen, cancellationToken);
            using var s = store.OpenSession();
            var drawing = await s.LoadAsync<Drawing>(DrawingService.DrawingId(documentKey), cancellationToken);
            var head = new DrawingContent
            {
                Id = FrozenId(documentKey, frozen),
                DrawingId = content.DrawingId,
                Version = content.Version,
                Generation = frozen,
                ChunkDepth = content.ChunkDepth,
                Head = content.Head,
                HeadRecords = content.HeadRecords,
                Cells = content.Cells,
                Rasters = content.Rasters,
                Bytes = content.Bytes,
                Crs = drawing?.Crs,
            };
            await s.StoreAsync(head, head.Id, cancellationToken);
            await s.SaveChangesAsync(cancellationToken);
        }
        catch
        {
            // A capture that failed leaves nothing behind that nobody counts.
            await drawings.DeleteGenerationAsync(documentKey, frozen, CancellationToken.None);
            throw;
        }
        return new EditorSnapshotCapture(frozen, content.Bytes);
    }

    /// <summary>
    /// Copies the frozen generation into a new current one, raises the content's version, drops the old generation and
    /// tells the drawing's tabs (<c>restored</c>). The frozen generation stays: the snapshot can be restored again.
    /// </summary>
    public async Task RestoreAsync(string documentKey, string reference, CancellationToken cancellationToken)
    {
        using var read = store.OpenSession();
        var frozen = reference.StartsWith(DrawingContent.FrozenPrefix, StringComparison.Ordinal)
            ? await read.LoadAsync<DrawingContent>(FrozenId(documentKey, reference), cancellationToken)
            : null;
        if (frozen is null) throw new InvalidOperationException("The snapshot's content is gone.");
        var drawing = await session.LoadAsync<Drawing>(DrawingService.DrawingId(documentKey), cancellationToken)
            ?? throw new InvalidOperationException("The drawing is gone.");

        var generation = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8));
        long entities;
        try
        {
            entities = await CopyAsync(documentKey, reference, generation, cancellationToken);
        }
        catch
        {
            await drawings.DeleteGenerationAsync(documentKey, generation, CancellationToken.None);
            throw;
        }

        // A raster stored after a save writes the content document without moving its version, so the swap tries again.
        string old;
        long version;
        for (var attempt = 1; ; attempt++)
        {
            using var s = store.OpenSession();
            s.OptimisticConcurrency = true;
            var content = await s.LoadAsync<DrawingContent>(DrawingService.ContentId(documentKey), cancellationToken)
                ?? await DrawingService.StoreEmptyContentAsync(s, drawing, documentKey, cancellationToken);
            old = content.Generation;
            content.Generation = generation;
            content.Version++;
            content.ChunkDepth = frozen.ChunkDepth;
            content.Head = frozen.Head;
            content.HeadRecords = frozen.HeadRecords;
            content.Cells = frozen.Cells;
            content.Rasters = frozen.Rasters;
            content.Bytes = frozen.Bytes;
            version = content.Version;
            // The system goes with the coordinates, in the same write.
            if (frozen.Crs is { } crs && await s.LoadAsync<Drawing>(DrawingService.DrawingId(documentKey), cancellationToken) is { } restored) restored.Crs = crs;
            try
            {
                await s.SaveChangesAsync(cancellationToken);
                break;
            }
            catch (SparkStoreConcurrencyException) when (attempt < 3)
            {
            }
            catch
            {
                await drawings.DeleteGenerationAsync(documentKey, generation, CancellationToken.None);
                throw;
            }
        }

        if (frozen.Crs is not null) drawing = await drawings.ReloadAsync(drawing, cancellationToken) ?? throw new InvalidOperationException("The drawing is gone.");
        drawing.EntityCount = entities;
        drawing.ContentBytes = frozen.Bytes;
        drawings.Touch(drawing, entities: true);
        await session.SaveChangesAsync(cancellationToken);
        if (old != generation) await drawings.DeleteGenerationAsync(documentKey, old, cancellationToken);
        leases.Replaced(documentKey);
        channels.PublishRestored(documentKey, version, drawing.Crs);
    }

    public async Task DeleteAsync(string documentKey, string reference, CancellationToken cancellationToken)
    {
        if (!reference.StartsWith(DrawingContent.FrozenPrefix, StringComparison.Ordinal)) return;
        await drawings.DeleteGenerationAsync(documentKey, reference, cancellationToken);
        using var s = store.OpenSession();
        s.Delete(typeof(DrawingContent), FrozenId(documentKey, reference));
        await s.SaveChangesAsync(cancellationToken);
    }

    private async Task<DrawingContent> ReadContentAsync(string key, CancellationToken ct)
    {
        using var s = store.OpenSession();
        var content = await s.LoadAsync<DrawingContent>(DrawingService.ContentId(key), ct);
        if (content is not null) return content;
        // Never saved or imported: version 1 of an empty head, which freezes as nothing to copy.
        var drawing = await session.LoadAsync<Drawing>(DrawingService.DrawingId(key), ct)
            ?? throw new InvalidOperationException("The drawing is gone.");
        return DrawingService.EmptyContent(drawing, key);
    }

    /// <summary>
    /// Copies every chunk, cell and raster of <paramref name="from"/> into <paramref name="to"/>, in batches. The cells'
    /// and rasters' files are copied after their documents exist (RavenDB copies an attachment onto a stored document
    /// only, and shares its bytes). Returns the cells' entities, as the content's drawing counts them.
    /// </summary>
    private async Task<long> CopyAsync(string key, string from, string to, CancellationToken ct)
    {
        var entities = 0L;
        var documents = new List<(string Id, object Document)>();
        var attachments = new List<(string From, string To, string Name)>();

        async Task FlushAsync()
        {
            if (documents.Count == 0) return;
            using var write = store.OpenSession();
            foreach (var (id, document) in documents) await write.StoreAsync(document, id, ct);
            await write.SaveChangesAsync(ct);
            if (attachments.Count > 0)
            {
                foreach (var (source, target, name) in attachments) await entityFiles.CopyAsync(write, source, name, target, name, ct);
                await write.SaveChangesAsync(ct);
            }
            documents.Clear();
            attachments.Clear();
        }

        async Task AddAsync(string id, object document)
        {
            documents.Add((id, document));
            if (documents.Count >= Batch) await FlushAsync();
        }

        using var read = store.OpenSession();
        await foreach (var row in read.StreamStartingWithAsync<DrawingChunk>(DrawingService.ChunkPrefix(key, from), ct))
        {
            var chunk = row.Document;
            await AddAsync(DrawingService.ChunkId(key, to, chunk.Key), new DrawingChunk
            {
                Id = DrawingService.ChunkId(key, to, chunk.Key),
                DrawingId = chunk.DrawingId,
                Generation = to,
                Key = chunk.Key,
                Count = chunk.Count,
                Json = chunk.Json,
            });
        }
        await FlushAsync();

        await foreach (var row in read.StreamStartingWithAsync<DrawingCell>(DrawingService.CellPrefix(key, from), ct))
        {
            var cell = row.Document;
            var id = DrawingService.CellId(key, to, cell.Cell);
            entities += cell.Entities;
            attachments.Add((row.Id!, id, DrawingCell.RecordsAttachment));
            await AddAsync(id, new DrawingCell
            {
                Id = id,
                DrawingId = cell.DrawingId,
                Generation = to,
                Cell = cell.Cell,
                Entities = cell.Entities,
                Primitives = cell.Primitives,
                Records = cell.Records,
                Bytes = cell.Bytes,
                GzipBytes = cell.GzipBytes,
                Box = cell.Box,
                Version = cell.Version,
            });
        }
        await FlushAsync();

        await foreach (var row in read.StreamStartingWithAsync<DrawingRaster>(DrawingService.RasterPrefix(key, from), ct))
        {
            var raster = row.Document;
            var id = DrawingService.RasterId(key, to, raster.Raster);
            attachments.Add((row.Id!, id, DrawingRaster.ColourAttachment));
            attachments.Add((row.Id!, id, DrawingRaster.LayerAttachment));
            await AddAsync(id, new DrawingRaster
            {
                Id = id,
                DrawingId = raster.DrawingId,
                Generation = to,
                Raster = raster.Raster,
                Count = raster.Count,
                Type = raster.Type,
                ColourBytes = raster.ColourBytes,
                LayerBytes = raster.LayerBytes,
                Version = raster.Version,
            });
        }
        await FlushAsync();
        return entities;
    }
}

/// <summary>
/// Who may use a drawing's snapshots (D26, D4): the owner only, and the owner's other tabs are refused a take or a restore
/// while one holds the editing lease, as they are refused a save.
/// </summary>
[Register(typeof(IEditorSnapshotAccess), ServiceLifetime.Scoped)]
public sealed partial class MercatorSnapshotAccess : IEditorSnapshotAccess
{
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingLeases leases;

    public async Task<EditorSnapshotDecision> AuthorizeAsync(string documentKey, EditorSnapshotOperation operation, string? origin, CancellationToken cancellationToken)
    {
        if (access.UserId is not { } userId) return EditorSnapshotDecision.Unauthenticated;
        var (drawing, _) = await drawings.LoadOwnedAsync(documentKey, cancellationToken);
        // Someone else's drawing is a 404, so ids do not leak (D26).
        if (drawing is null) return EditorSnapshotDecision.NotFound;
        if (operation is EditorSnapshotOperation.Take or EditorSnapshotOperation.Restore && leases.HeldByAnother(documentKey, origin))
            return EditorSnapshotDecision.Locked;
        return EditorSnapshotDecision.Allow(MercatorAccess.StorageOwnerOf(drawing)!, userId);
    }
}

/// <summary>The snapshots count in the storage allowance of D29, with the drawings' content (<see cref="DrawingService.StorageBytesAsync"/>).</summary>
[Register(typeof(IEditorSnapshotQuota), ServiceLifetime.Scoped)]
public sealed partial class MercatorSnapshotQuota : IEditorSnapshotQuota
{
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    public async Task<bool> HasRoomAsync(string ownerId, long additionalBytes, CancellationToken cancellationToken)
        => await drawings.StorageBytesAsync(ownerId, cancellationToken, fresh: true) + additionalBytes <= quotas.Value.MaxStorageBytes;
}

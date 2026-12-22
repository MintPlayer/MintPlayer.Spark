using System.Text.RegularExpressions;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>Copies one of the caller's files to the drawing named in the route (a sheet template's logo, D24).</summary>
public sealed record CopyFileRequest(string? FromDrawing, string? FileId);

/// <summary>
/// The files of a drawing (annotation PRD D17, D25, D26): list, download, delete and copy. Adding one is an upload session
/// (<see cref="DrawingFileUploadHandler"/>). Reading and editing go through <see cref="MercatorAccess"/> like every other
/// part of a drawing: a file can be read by whoever may read its drawing, and added, deleted or copied into by whoever may edit it. A
/// survey's job is read and listed only by whoever may edit the drawing (field scans PRD D32, <see cref="IsEditorsOnly"/>).
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class DrawingFileService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly ISparkEntityFiles entityFiles;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly TileStore tiles;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    [GeneratedRegex("^[0-9a-f]{32}$")]
    internal static partial Regex FileKey();

    /// <summary>A file's name for a label: no path, no control characters, at most 200 characters, never empty.</summary>
    internal static string CleanName(string? name)
    {
        var last = (name ?? string.Empty).Replace('\\', '/').Split('/')[^1];
        var clean = new string(last.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (clean.Length > 200) clean = clean[..200];
        return clean.Length == 0 ? "file" : clean;
    }

    internal static object Shape(string drawingKey, DrawingFile f) => new
    {
        id = f.Id![DrawingFile.PrefixOf(drawingKey).Length..],
        name = f.Name,
        kind = f.Kind,
        contentType = f.ContentType,
        bytes = f.Bytes,
        sha256 = f.Sha256,
        width = f.Width,
        height = f.Height,
        createdAt = f.CreatedAt,
        source = f.Source,
        download = DownloadPath(drawingKey, f.Id![DrawingFile.PrefixOf(drawingKey).Length..]),
    };

    /// <summary>Whether a text is a source's id (<see cref="DrawingFile.Source"/>): 32 lower-case hexadecimal digits.</summary>
    public static bool IsSource(string text) => text.Length == 32 && text.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    public static string DownloadPath(string drawingKey, string fileKey) => $"/api/mercator/drawings/{drawingKey}/files/{fileKey}";

    /// <summary>The drawing's complete files, oldest first, and what they and the account's other content take of the storage.</summary>
    public async Task<IResult> ListAsync(string key, CancellationToken ct)
    {
        var (drawing, error) = await access.LoadReadableAsync(key, ct);
        if (drawing is null) return error!;
        var mayEdit = MercatorAccess.CanEdit(drawing, access.UserId);
        var list = (await CompleteFilesAsync(key, ct)).Where(f => mayEdit || !IsEditorsOnly(f)).ToList();
        var storage = MercatorStarter.IsStarter(key) ? 0 : await drawings.StorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, ct);
        return TypedResults.Ok(new
        {
            files = list.Select(f => Shape(key, f)),
            storageBytes = storage,
            maxStorageBytes = MercatorStarter.IsStarter(key) ? quotas.Value.MaxStorageBytes : await drawings.ShownMaxStorageBytesAsync(MercatorAccess.StorageOwnerOf(drawing)!, storage, ct),
        });
    }

    internal async Task<List<DrawingFile>> CompleteFilesAsync(string key, CancellationToken ct)
        => (await PrefixPages.LoadAllAsync<DrawingFile>(session, DrawingFile.PrefixOf(key), ct))
            .Where(f => f.Complete)
            .OrderBy(f => f.CreatedAt)
            .ToList();

    /// <summary>
    /// A survey's job is shared with whoever may edit the drawing, not with whoever may only read it (field scans PRD D32): it holds the
    /// survey's measurements, which an editor computes the drawing's points from again.
    /// </summary>
    internal static bool IsEditorsOnly(DrawingFile file) => file.Kind is DrawingFile.KindJob or DrawingFile.KindJobXml;

    /// <summary>The file, if it is a complete file of a drawing the caller may read, and a survey's job only for whoever may edit it.</summary>
    internal async Task<(DrawingFile? File, IResult? Error)> LoadReadableFileAsync(string key, string fileKey, CancellationToken ct)
    {
        var (drawing, error) = await access.LoadReadableAsync(key, ct);
        if (drawing is null) return (null, error);
        var (file, missing) = await LoadFileAsync(key, fileKey, ct);
        if (file is not null && IsEditorsOnly(file) && !MercatorAccess.CanEdit(drawing, access.UserId)) return (null, TypedResults.NotFound());
        return (file, missing);
    }

    private async Task<(DrawingFile? File, IResult? Error)> LoadFileAsync(string key, string fileKey, CancellationToken ct)
    {
        if (!FileKey().IsMatch(fileKey)) return (null, TypedResults.NotFound());
        var file = await session.LoadAsync<DrawingFile>(DrawingFile.IdOf(key, fileKey), ct);
        return file is { Complete: true } ? (file, null) : (null, TypedResults.NotFound());
    }

    /// <summary>The file's bytes with their headers and ranges (<see cref="StoredFileResult"/>).</summary>
    public async Task<IResult> DownloadAsync(string key, string fileKey, CancellationToken ct)
    {
        var (file, error) = await LoadReadableFileAsync(key, fileKey, ct);
        if (file is null) return error!;
        return new StoredFileResult(files, files.EntityKey(file.Id!, DrawingFile.ContentFile), file.Name, file.ContentType, file.Bytes, file.Sha256);
    }

    public async Task<IResult> DeleteAsync(string key, string fileKey, CancellationToken ct)
    {
        var (drawing, error) = await access.LoadEditableAsync(key, ct);
        if (drawing is null) return error!;
        var (file, missing) = await LoadFileAsync(key, fileKey, ct);
        if (file is null) return missing!;
        session.Delete(file);
        await session.SaveChangesAsync(ct);
        // RavenDB's attachment went with the document; another store's object is removed here, and Files' reconcile
        // would take it later if this failed.
        await files.DeleteAsync(files.EntityKey(file.Id!, DrawingFile.ContentFile), ct);
        tiles.DeleteFile(key, fileKey);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Copies <see cref="CopyFileRequest.FileId"/> of one drawing the caller may read into the drawing in the route, which the
    /// caller must be able to edit, under the same quotas as an upload. RavenDB shares the stored bytes; the copy counts in the
    /// storage in full. The tiles are not copied: the copy makes its own when it is asked for them.
    /// </summary>
    public async Task<IResult> CopyAsync(string targetKey, CopyFileRequest request, CancellationToken ct)
    {
        var (target, error) = await access.LoadEditableAsync(targetKey, ct);
        if (target is null) return error!;
        if (request.FromDrawing is not { } fromKey || request.FileId is not { } fileKey)
            return new MercatorRefusal(400, "file.copy", "A copy names the drawing and the file to copy.").ToResult();
        var (file, missing) = await LoadReadableFileAsync(fromKey, fileKey, ct);
        if (file is null) return missing!;

        var owner = MercatorAccess.StorageOwnerOf(target)!;
        if (await drawings.RoomRefusalAsync(owner, await drawings.StorageBytesAsync(owner, ct, fresh: true) + file.Bytes, file.Bytes, ct) is { } room)
            return room.ToResult();

        var copy = Clone(file, targetKey, owner);
        await session.StoreAsync(copy, copy.Id!, ct);
        await session.SaveChangesAsync(ct);
        try
        {
            await entityFiles.CopyAsync(session, file.Id!, DrawingFile.ContentFile, copy.Id!, DrawingFile.ContentFile, ct);
            await session.SaveChangesAsync(ct);
        }
        catch
        {
            using var undo = store.OpenSession();
            undo.Delete(typeof(DrawingFile), copy.Id!);
            await undo.SaveChangesAsync(CancellationToken.None);
            throw;
        }
        return TypedResults.Ok(new { file = Shape(targetKey, copy) });
    }

    /// <summary>
    /// Every file of <paramref name="fromKey"/> into <paramref name="toKey"/>, for a drawing that is copied (Remix, #849). Nothing
    /// copies a drawing today; this is what that copy calls, so its files follow it (D17). Quotas are the caller's to check
    /// first: <paramref name="bytes"/> is what the copy adds.
    /// </summary>
    internal async Task<long> CopyAllAsync(string fromKey, string toKey, string ownerId, CancellationToken ct)
    {
        long bytes = 0;
        foreach (var file in await CompleteFilesAsync(fromKey, ct))
        {
            var copy = Clone(file, toKey, ownerId);
            await session.StoreAsync(copy, copy.Id!, ct);
            await session.SaveChangesAsync(ct);
            await entityFiles.CopyAsync(session, file.Id!, DrawingFile.ContentFile, copy.Id!, DrawingFile.ContentFile, ct);
            await session.SaveChangesAsync(ct);
            bytes += file.Bytes;
        }
        return bytes;
    }

    private static DrawingFile Clone(DrawingFile file, string toKey, string ownerId) => new()
    {
        Id = DrawingFile.IdOf(toKey, Guid.NewGuid().ToString("N")),
        DrawingId = DrawingService.DrawingId(toKey),
        OwnerId = ownerId,
        Name = file.Name,
        Kind = file.Kind,
        ContentType = file.ContentType,
        Bytes = file.Bytes,
        Sha256 = file.Sha256,
        Width = file.Width,
        Height = file.Height,
        Complete = true,
        CreatedAt = DateTimeOffset.UtcNow,
        Source = file.Source,
    };
}

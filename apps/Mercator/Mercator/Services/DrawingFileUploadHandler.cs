using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// Adding a file to a drawing as an upload session (annotation PRD D17, D25, D26), the way a drawing and a report arrive: the
/// browser sends its parts in batches, three at once, and retries a failed one; kind <c>mercator.file</c>, target the drawing's
/// key, <c>{ fileName, bytes }</c> to open and <c>{ parts, bytes }</c> to commit, the parts named <c>1</c>, <c>2</c>, ... in
/// order. Nothing caps the file but the account's storage (D33).
/// </summary>
/// <remarks>
/// The open makes the file's document (not complete, so not listed and not counted) and each part becomes one object of Files'
/// store as it arrives, outside any request's memory. The commit joins the parts into one scratch file, takes its SHA-256, reads
/// its type from the bytes, checks the picture's size from its header and the storage once more, writes the one object, drops
/// the parts and completes the document. The file is stored byte for byte as it was sent (D25).
/// </remarks>
public sealed partial class DrawingFileUploadHandler : ISparkUploadSessionHandler
{
    public const string FileKind = "mercator.file";

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    private sealed record OpenData(string? FileName, long? Bytes, string? Source);

    private sealed record CommitData(int? Parts, long? Bytes);

    private MercatorQuotas Q => quotas.Value;

    public string Kind => FileKind;

    public async Task<SparkUploadResult> OpenAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        var key = upload.Target;
        var drawing = await access.LoadEditableAsync(key, upload.UserId, cancellationToken);
        if (drawing is null) return Refused(404, "file.drawing", "The drawing is not there, or it is not yours to change.");
        var request = data.ValueKind == JsonValueKind.Object ? data.Deserialize<OpenData>(JsonSerializerOptions.Web) : null;
        if (request?.FileName is not { Length: > 0 } fileName) return Refused(400, "file.invalid", "A file needs its name.");
        if (request.Source is { } source && !DrawingFileService.IsSource(source))
            return Refused(400, "file.source", "A file's source is 32 lower-case hexadecimal digits.");

        // A file counts as soon as it is complete; the open checks what the browser says it will send, the commit what arrived.
        var owner = MercatorAccess.StorageOwnerOf(drawing)!;
        var declared = Math.Max(0, request.Bytes ?? 0);
        if (await drawings.RoomRefusalAsync(owner, await drawings.StorageBytesAsync(owner, cancellationToken, fresh: true) + declared, declared, cancellationToken) is { } room)
            return SparkUploadResult.Refused(room.Status, room.Code, room.English);

        var fileKey = Guid.NewGuid().ToString("N");
        var file = new DrawingFile
        {
            Id = DrawingFile.IdOf(key, fileKey),
            DrawingId = drawing.Id!,
            OwnerId = owner,
            Name = DrawingFileService.CleanName(fileName),
            CreatedAt = DateTimeOffset.UtcNow,
            Source = request.Source,
        };
        using var write = store.OpenSession();
        await write.StoreAsync(file, file.Id!, cancellationToken);
        await write.SaveChangesAsync(cancellationToken);
        return SparkUploadResult.Success(new { key = fileKey }, file.Id);
    }

    public async Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo upload, SparkUploadPart part, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return Gone();
        if (!int.TryParse(part.Name, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
            || index is < 1 or > 999_999
            || part.Name != index.ToString(CultureInfo.InvariantCulture))
            return Invalid("A part is named by its number, from 1.");
        if (!await ExistsAsync(id, cancellationToken)) return Gone();

        // To a scratch file first, so a part shorter than declared fails here and no part is held in memory.
        var path = Path.Combine(Path.GetTempPath(), "mercator-file-" + Path.GetRandomFileName());
        await using var buffer = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        await part.Content.CopyToAsync(buffer, cancellationToken);
        buffer.Position = 0;
        try
        {
            await files.WriteAsync(files.EntityKey(id, DrawingFile.PartName(index)), buffer, "application/octet-stream", cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // RavenDB refuses an attachment of a document deleted since the check above.
            if (await ExistsAsync(id, cancellationToken)) throw;
            return Gone();
        }
        return null;
    }

    public Task<SparkUploadResult?> FlushAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
        => Task.FromResult<SparkUploadResult?>(null);

    public async Task<SparkUploadResult> CommitAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return Gone();
        var request = data.ValueKind == JsonValueKind.Object ? data.Deserialize<CommitData>(JsonSerializerOptions.Web) : null;
        if (request is not { Parts: > 0 and var parts, Bytes: >= 0 and var bytes })
            return Invalid("The commit names how many parts there are and their bytes.");

        var key = upload.Target;
        var drawing = await access.LoadEditableAsync(key, upload.UserId, cancellationToken);
        if (drawing is null) return Refused(404, "file.drawing", "The drawing is not there, or it is not yours to change.");

        using var read = store.OpenSession();
        var file = await read.LoadAsync<DrawingFile>(id, cancellationToken);
        if (file is null) return Gone();
        if (file.Complete) return Done(key, file);

        var prefix = files.EntityPrefix(id);
        var stored = new Dictionary<string, long>(StringComparer.Ordinal);
        await foreach (var item in files.ListAsync(prefix, cancellationToken))
        {
            var name = item.Key[prefix.Length..];
            if (name.StartsWith("part-", StringComparison.Ordinal)) stored[name] = item.Length;
        }
        long total = 0;
        for (var i = 1; i <= parts; i++)
        {
            if (!stored.TryGetValue(DrawingFile.PartName(i), out var size)) return SparkUploadResult.Refused(400, "file.parts", $"Part {i} of {parts} has not arrived.");
            total += size;
        }
        if (stored.Count != parts) return SparkUploadResult.Refused(400, "file.parts", $"More than {parts} parts arrived.");
        if (total != bytes) return SparkUploadResult.Refused(400, "file.bytes", $"The parts hold {total} bytes, not {bytes}.");

        var owner = MercatorAccess.StorageOwnerOf(drawing)!;
        // The parts are on the disk already: the open checked the disk's floor.
        if (await drawings.RoomRefusalAsync(owner, await drawings.StorageBytesAsync(owner, cancellationToken, fresh: true) + total, 0, cancellationToken) is { } room)
            return SparkUploadResult.Refused(room.Status, room.Code, room.English);

        // The parts, joined in order into one scratch file: hashed as they go, then sniffed and stored as one object.
        var path = Path.Combine(Path.GetTempPath(), "mercator-file-" + Path.GetRandomFileName());
        await using var joined = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[81920];
        for (var i = 1; i <= parts; i++)
        {
            await using var part = await files.OpenReadAsync(files.EntityKey(id, DrawingFile.PartName(i)), cancellationToken)
                ?? throw new InvalidOperationException($"Part {i} is gone.");
            int n;
            while ((n = await part.ReadAsync(buffer, cancellationToken)) > 0)
            {
                hash.AppendData(buffer, 0, n);
                await joined.WriteAsync(buffer.AsMemory(0, n), cancellationToken);
            }
        }
        if (joined.Length != bytes) return SparkUploadResult.Refused(400, "file.bytes", $"The parts hold {joined.Length} bytes, not {bytes}.");

        var sniffed = MercatorFileSniffer.SniffDrawingFile(joined);
        // A survey's job is kept without its login and its properties (field scans PRD D32): those bytes, not the ones sent, are stored.
        var job = sniffed is null ? await KeptJobAsync(joined, cancellationToken) : null;
        if (job is { Kept: null }) return SparkUploadResult.Refused(415, "file.job", "Mercator keeps a job of Trimble Access, or its JobXML, only when it reads it, so that its login and its serials are surely left out.");
        if (job is { Kept: not null }) sniffed = new SniffedFile(job.Value.Kind, job.Value.ContentType, 0, 0);
        if (sniffed is null) return SparkUploadResult.Refused(415, "file.type", "Mercator keeps pictures (JPEG, PNG, TIFF, WebP, GIF, BMP), PDF files, 3D models (glTF, GLB, OBJ, STEP), jobs of Trimble Access and their JobXML.");
        if ((long)sniffed.Width * sniffed.Height > Q.MaxFilePixels)
            return SparkUploadResult.Refused(400, "file.pixels", $"The picture claims {sniffed.Width} x {sniffed.Height} pixels, more than the {Q.MaxFilePixels / 1_000_000} megapixels allowed.");

        joined.Position = 0;
        if (job is { Kept: { } emptied })
            await files.WriteAsync(files.EntityKey(id, DrawingFile.ContentFile), new MemoryStream(emptied, writable: false), sniffed.ContentType, cancellationToken);
        else
            await files.WriteAsync(files.EntityKey(id, DrawingFile.ContentFile), joined, sniffed.ContentType, cancellationToken);
        foreach (var name in stored.Keys) await files.DeleteAsync(prefix + name, cancellationToken);

        // Read again: the object was written to the document after this session loaded it.
        using var finish = store.OpenSession();
        file = await finish.LoadAsync<DrawingFile>(id, cancellationToken) ?? throw new InvalidOperationException("The file is gone.");
        file.Kind = sniffed.Kind;
        file.ContentType = sniffed.ContentType;
        file.Width = sniffed.Width;
        file.Height = sniffed.Height;
        file.Bytes = total;
        file.Sha256 = Convert.ToHexStringLower(job is { Kept: { } held } ? SHA256.HashData(held) : hash.GetHashAndReset());
        file.Complete = true;
        await finish.SaveChangesAsync(cancellationToken);
        return Done(key, file);
    }

    /// <summary>
    /// What a file that is no picture, PDF or model is as a survey's job: null when it is not a job; <c>Kept</c> null when it is one whose
    /// records can't be found, so it is not known where its login is. Emptying keeps the job's length (<see cref="SurveyJobFile"/>).
    /// </summary>
    private static async Task<(byte[]? Kept, string Kind, string ContentType)?> KeptJobAsync(FileStream joined, CancellationToken cancellationToken)
    {
        joined.Position = 0;
        var head = new byte[4096];
        var read = await joined.ReadAtLeastAsync(head, head.Length, throwOnEndOfStream: false, cancellationToken);
        var span = head.AsSpan(0, read);
        // A JobXML (field notes PRD D53) is kept the same way, emptied of what could be personal; a file that is not well formed is not kept.
        var xml = !SurveyJobFile.IsJob(span) && SurveyJobXml.IsJobXml(span);
        if (!xml && !SurveyJobFile.IsJob(span)) return null;
        var (kind, contentType, most) = xml
            ? (DrawingFile.KindJobXml, SurveyJobXml.ContentType, SurveyJobXml.MostBytes)
            : (DrawingFile.KindJob, SurveyJobFile.ContentType, SurveyJobFile.MostBytes);
        if (joined.Length > most) return (null, kind, contentType);
        var bytes = new byte[joined.Length];
        joined.Position = 0;
        await joined.ReadExactlyAsync(bytes, cancellationToken);
        return (xml ? SurveyJobXml.Kept(bytes) : SurveyJobFile.Kept(bytes), kind, contentType);
    }

    /// <summary>Deletes a file whose upload did not complete, with whatever parts it has.</summary>
    public async Task AbortAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return;
        using var s = store.OpenSession();
        var file = await s.LoadAsync<DrawingFile>(id, cancellationToken);
        if (file is null || file.Complete) return;
        s.Delete(file);
        await s.SaveChangesAsync(cancellationToken);
        // Another store's parts: Files' reconcile would remove them; this does it now.
        var prefix = files.EntityPrefix(id);
        await foreach (var item in files.ListAsync(prefix, cancellationToken)) await files.DeleteAsync(item.Key, cancellationToken);
    }

    private SparkUploadResult Done(string drawingKey, DrawingFile file) => SparkUploadResult.Success(new { file = DrawingFileService.Shape(drawingKey, file) });

    private async Task<bool> ExistsAsync(string id, CancellationToken cancellationToken)
    {
        using var s = store.OpenSession();
        return await s.ExistsAsync(typeof(DrawingFile), id, cancellationToken);
    }

    private static SparkUploadResult Refused(int status, string code, string message) => SparkUploadResult.Refused(status, code, message);

    private static SparkUploadResult Gone() => Refused(404, "file.gone", "The file is gone: it was sent, given up or deleted.");

    private static SparkUploadResult Invalid(string message) => Refused(400, "file.invalid", message);
}

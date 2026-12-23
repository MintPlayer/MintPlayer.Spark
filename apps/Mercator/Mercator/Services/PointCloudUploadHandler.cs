using System.Globalization;
using System.IO.Compression;
using System.Text.Json;
using System.Text.RegularExpressions;
using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>The names of the objects of a stored point cloud, and what a slab is (docs/mercator_field_notes_PRD.md D55, S30).</summary>
public static partial class PointCloudSlabs
{
    /// <summary>
    /// A part is at most this many bytes. A slab is 4 MB at most (the upload's part size, and what a RavenDB attachment is read and skipped in), except
    /// that a tile larger than that is a slab of its own, as large as a tile can be.
    /// </summary>
    public const long MaxSlabBytes = 16L * 1024 * 1024;

    /// <summary>The gzipped index is at most this big, and so is it unpacked (a cloud of a billion points has about 7 MB).</summary>
    public const long MaxIndexBytes = 64L * 1024 * 1024;

    /// <summary>More tiles than any cloud has: a billion points make about 33,000.</summary>
    public const int MaxTiles = 2_000_000;

    public const string IndexFile = "index.json.gz";

    /// <summary>The name of the upload's part that holds the index; the slabs are parts named by their number from 1.</summary>
    public const string IndexPart = "index";

    /// <summary>The object of slab <paramref name="number"/> (from 1); the name the index's tiles give in <c>file</c>.</summary>
    public static string Name(int number) => $"slab-{number:D6}";

    [GeneratedRegex("^slab-([0-9]{6})$")]
    private static partial Regex SlabName();

    /// <summary>The number of the slab a tile names, or 0.</summary>
    public static int NumberOf(string? name)
        => name is not null && SlabName().Match(name) is { Success: true } m ? int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) : 0;

    /// <summary>The id of the cloud a route's key names.</summary>
    public static string IdOf(string key) => $"PointClouds/{key.ToLowerInvariant()}";

    /// <summary>
    /// The tiles of a cloud's index, as <c>(slab, at, bytes)</c>: null when the index is no JSON of the shape of a kept cloud (<c>index.tiles</c>).
    /// </summary>
    public static List<(int Slab, long At, long Bytes)>? TilesOf(byte[] json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("index", out var index) || index.ValueKind != JsonValueKind.Object
                || !index.TryGetProperty("tiles", out var tiles) || tiles.ValueKind != JsonValueKind.Array
                || tiles.GetArrayLength() > MaxTiles)
                return null;
            var list = new List<(int, long, long)>(tiles.GetArrayLength());
            foreach (var tile in tiles.EnumerateArray())
            {
                if (tile.ValueKind != JsonValueKind.Object
                    || !tile.TryGetProperty("file", out var file) || file.ValueKind != JsonValueKind.String
                    || !tile.TryGetProperty("at", out var at) || !at.TryGetInt64(out var from)
                    || !tile.TryGetProperty("bytes", out var bytes) || !bytes.TryGetInt64(out var length))
                    return null;
                var slab = NumberOf(file.GetString());
                if (slab == 0) return null;
                list.Add((slab, from, length));
            }
            return list;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>The index unpacked, at most <see cref="MaxIndexBytes"/>; null when it is no gzip or is larger.</summary>
    public static async Task<byte[]?> UnpackAsync(Stream gzipped, CancellationToken cancellationToken)
    {
        try
        {
            await using var gzip = new GZipStream(gzipped, CompressionMode.Decompress);
            using var all = new MemoryStream();
            var buffer = new byte[81920];
            int n;
            while ((n = await gzip.ReadAsync(buffer, cancellationToken)) > 0)
            {
                all.Write(buffer, 0, n);
                if (all.Length > MaxIndexBytes) return null;
            }
            return all.ToArray();
        }
        catch (InvalidDataException)
        {
            return null;
        }
    }
}

/// <summary>
/// A point cloud's tiles as an upload session (docs/mercator_field_notes_PRD.md D55): kind <c>mercator.cloud</c>, target the cloud's key. The
/// browser made the tiles and cut them in slabs of at most 4 MB (a tile never across two); each slab is a part named by its number from 1, and
/// the index (gzipped, with what the browser kept of the cloud) is the part <c>index</c>, sent last. <c>{ bytes }</c> opens, the slabs' bytes
/// declared, and <c>{ slabs, bytes }</c> commits.
/// </summary>
/// <remarks>
/// A drawing's file joins its parts on the commit; the slabs are what is served, so they stay the objects they arrived as, and the commit
/// checks their count and bytes and that every tile of the index lies inside its slab. The cloud counts in the storage (<c>TileBytes</c>) only
/// from the commit on, and the open and the commit both check the room, as a file's upload does.
/// </remarks>
public sealed partial class PointCloudUploadHandler : ISparkUploadSessionHandler
{
    public const string CloudKind = "mercator.cloud";

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IFileStore files;
    [Inject] private readonly DrawingService drawings;

    private sealed record OpenData(long? Bytes);

    private sealed record CommitData(int? Slabs, long? Bytes);

    public string Kind => CloudKind;

    public async Task<SparkUploadResult> OpenAsync(SparkUploadSessionInfo upload, JsonElement data, CancellationToken cancellationToken)
    {
        var cloud = await OwnCloudAsync(upload, cancellationToken);
        if (cloud is null) return Refused(404, "cloud.gone", "The point cloud is not there, or it is not yours.");
        if (cloud.Stored) return Refused(409, "cloud.stored", "The tiles of this point cloud are on the server already.");
        var request = data.ValueKind == JsonValueKind.Object ? data.Deserialize<OpenData>(JsonSerializerOptions.Web) : null;
        if (request is not { Bytes: >= 0 and var declared }) return Refused(400, "cloud.invalid", "An upload names the bytes of its slabs.");

        var owner = cloud.CreatedBy!;
        if (await drawings.RoomRefusalAsync(owner, await drawings.StorageBytesAsync(owner, cancellationToken, fresh: true) + declared, declared, cancellationToken) is { } room)
            return SparkUploadResult.Refused(room.Status, room.Code, room.English);
        // Slabs of an upload that was given up stay as they are: a new one starts clean, so that what the commit counts is what this one sent.
        await DeleteObjectsAsync(cloud.Id!, cancellationToken);
        return SparkUploadResult.Success(new { id = cloud.Id }, cloud.Id);
    }

    public async Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo upload, SparkUploadPart part, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return Gone();
        string objectName;
        if (part.Name == PointCloudSlabs.IndexPart) objectName = PointCloudSlabs.IndexFile;
        else if (int.TryParse(part.Name, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number is >= 1 and <= 999_999 && part.Name == number.ToString(CultureInfo.InvariantCulture))
            objectName = PointCloudSlabs.Name(number);
        else return Invalid("A part is a slab, named by its number from 1, or the index.");
        if (!await ExistsAsync(id, cancellationToken)) return Gone();

        var path = Path.Combine(Path.GetTempPath(), "mercator-cloud-" + Path.GetRandomFileName());
        await using var buffer = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        await part.Content.CopyToAsync(buffer, cancellationToken);
        var limit = objectName == PointCloudSlabs.IndexFile ? PointCloudSlabs.MaxIndexBytes : PointCloudSlabs.MaxSlabBytes;
        if (buffer.Length > limit) return Invalid($"A part has at most {limit} bytes.");
        buffer.Position = 0;
        try
        {
            await files.WriteAsync(files.EntityKey(id, objectName), buffer, "application/octet-stream", cancellationToken);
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
        if (request is not { Slabs: > 0 and var slabs, Bytes: >= 0 and var bytes })
            return Invalid("The commit names how many slabs there are and their bytes.");

        var cloud = await OwnCloudAsync(upload, cancellationToken);
        if (cloud is null || cloud.Id != id) return Gone();
        if (cloud.Stored) return Done(cloud);

        var prefix = files.EntityPrefix(id);
        var sizes = new Dictionary<string, long>(StringComparer.Ordinal);
        await foreach (var item in files.ListAsync(prefix, cancellationToken)) sizes[item.Key[prefix.Length..]] = item.Length;
        var sizeOf = new long[slabs + 1];
        long total = 0;
        for (var i = 1; i <= slabs; i++)
        {
            if (!sizes.TryGetValue(PointCloudSlabs.Name(i), out var size)) return SparkUploadResult.Refused(400, "cloud.slabs", $"Slab {i} of {slabs} has not arrived.");
            sizeOf[i] = size;
            total += size;
        }
        if (sizes.Keys.Count(name => PointCloudSlabs.NumberOf(name) > 0) != slabs) return SparkUploadResult.Refused(400, "cloud.slabs", $"More than {slabs} slabs arrived.");
        if (total != bytes) return SparkUploadResult.Refused(400, "cloud.bytes", $"The slabs hold {total} bytes, not {bytes}.");
        if (!sizes.ContainsKey(PointCloudSlabs.IndexFile)) return SparkUploadResult.Refused(400, "cloud.index", "The index has not arrived.");

        // Every tile lies inside its slab: nothing is served that is not stored.
        await using (var read = await files.OpenReadAsync(files.EntityKey(id, PointCloudSlabs.IndexFile), cancellationToken))
        {
            var json = read is null ? null : await PointCloudSlabs.UnpackAsync(read, cancellationToken);
            var tiles = json is null ? null : PointCloudSlabs.TilesOf(json);
            if (tiles is null) return SparkUploadResult.Refused(400, "cloud.index", "The index is not the index of a point cloud's tiles.");
            if (tiles.Any(t => t.Slab > slabs || t.At < 0 || t.Bytes <= 0 || t.At + t.Bytes > sizeOf[t.Slab]))
                return SparkUploadResult.Refused(400, "cloud.index", "A tile of the index is not inside its slab.");
        }

        var owner = cloud.CreatedBy!;
        // The slabs are on the disk already: the open checked the disk's floor.
        if (await drawings.RoomRefusalAsync(owner, await drawings.StorageBytesAsync(owner, cancellationToken, fresh: true) + total, 0, cancellationToken) is { } room)
            return SparkUploadResult.Refused(room.Status, room.Code, room.English);

        // Read again: the objects were written to the document after this session loaded it.
        using var finish = store.OpenSession();
        var stored = await finish.LoadAsync<PointCloud>(id, cancellationToken) ?? throw new InvalidOperationException("The point cloud is gone.");
        stored.TileBytes = total;
        stored.Slabs = slabs;
        stored.Stored = true;
        await finish.SaveChangesAsync(cancellationToken);
        return Done(stored);
    }

    /// <summary>Drops the slabs of an upload that did not complete; the cloud's document stays, and the browser may send them again.</summary>
    public async Task AbortAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
    {
        if (upload.State is not { } id) return;
        using var s = store.OpenSession();
        var cloud = await s.LoadAsync<PointCloud>(id, cancellationToken);
        if (cloud is null || cloud.Stored) return;
        await DeleteObjectsAsync(id, cancellationToken);
    }

    private async Task DeleteObjectsAsync(string id, CancellationToken cancellationToken)
    {
        var prefix = files.EntityPrefix(id);
        var names = new List<string>();
        await foreach (var item in files.ListAsync(prefix, cancellationToken)) names.Add(item.Key);
        foreach (var name in names) await files.DeleteAsync(name, cancellationToken);
    }

    private async Task<PointCloud?> OwnCloudAsync(SparkUploadSessionInfo upload, CancellationToken cancellationToken)
    {
        using var s = store.OpenSession();
        var cloud = await s.LoadAsync<PointCloud>(PointCloudSlabs.IdOf(upload.Target), cancellationToken);
        return cloud is { CreatedBy: { } owner } && owner == upload.UserId ? cloud : null;
    }

    private async Task<bool> ExistsAsync(string id, CancellationToken cancellationToken)
    {
        using var s = store.OpenSession();
        return await s.ExistsAsync(typeof(PointCloud), id, cancellationToken);
    }

    private static SparkUploadResult Done(PointCloud cloud) => SparkUploadResult.Success(new { id = cloud.Id, tileBytes = cloud.TileBytes, slabs = cloud.Slabs });

    private static SparkUploadResult Refused(int status, string code, string message) => SparkUploadResult.Refused(status, code, message);

    private static SparkUploadResult Gone() => Refused(404, "cloud.gone", "The point cloud is gone: it was sent, given up or deleted.");

    private static SparkUploadResult Invalid(string message) => Refused(400, "cloud.invalid", message);
}

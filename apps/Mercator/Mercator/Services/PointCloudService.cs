using System.Security.Cryptography;
using System.Text;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>The cloud a browser is about to make tiles of: how many points it has, for the room they need (field notes PRD D55).</summary>
public sealed record PointCloudRoomRequest(long Points);

/// <summary>The box round a cloud, in its own unit.</summary>
public sealed record PointCloudBoxState(double MinX, double MinY, double MinZ, double MaxX, double MaxY, double MaxZ);

/// <summary>One of the files of a cloud.</summary>
public sealed record PointCloudFileState(string? Name, long Points);

/// <summary>A cloud that a browser made tiles of (docs/mercator_point_clouds_PRD.md D1): what is known of it, and never a point.</summary>
public sealed record PointCloudRequest(
    string? Name,
    long Points,
    string? Crs,
    double Unit,
    PointCloudBoxState? Box,
    List<PointCloudFileState>? Files,
    string? Fingerprint);

/// <summary>What a page needs of a cloud to show it.</summary>
public sealed record PointCloudState(
    long Points,
    string? Crs,
    double Unit,
    PointCloudBoxState? Box,
    IReadOnlyList<PointCloudFileState> Files,
    string Fingerprint,
    bool Stored = false);

/// <summary>
/// A user's point clouds (docs/mercator_point_clouds_PRD.md D1, D2). The server keeps their name, size and place; their points stay in the
/// browser that opened the files.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class PointCloudService
{
    public const int MaxNameLength = 200;
    public const int MaxNotesLength = 10_000;

    /// <summary>A job of the owner's example has 231 files.</summary>
    public const int MaxFiles = 5_000;

    private const int MaxFileNameLength = 260;
    private const int MaxFingerprintLength = 100;

    /// <summary>More points than any scanner's job has, and far from what a number can hold.</summary>
    private const long MaxPoints = 1_000_000_000_000;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly IFileStore files;

    /// <summary>A user's clouds: at most the quota, so one request.</summary>
    internal static Task<List<PointCloud>> OfAsync(ISparkSession session, string ownerId, CancellationToken ct)
        => session.ToListAsync(session.Query<PointCloud>(DrawingService.IndexWait).Where(c => c.CreatedBy == ownerId), ct);

    /// <summary>The rules of a cloud, on every save. A name and a note are trimmed.</summary>
    public static MercatorRefusal? Check(PointCloud cloud)
    {
        cloud.Name = cloud.Name?.Trim() ?? string.Empty;
        cloud.Notes = string.IsNullOrWhiteSpace(cloud.Notes) ? null : cloud.Notes.Trim();
        cloud.Crs = string.IsNullOrWhiteSpace(cloud.Crs) ? null : cloud.Crs.Trim().ToUpperInvariant();
        if (cloud.Name.Length is 0 or > MaxNameLength)
            return new MercatorRefusal(400, "pointCloud.name", $"A point cloud has a name of at most {MaxNameLength} characters.", MaxNameLength);
        if (cloud.Notes?.Length > MaxNotesLength)
            return new MercatorRefusal(400, "pointCloud.notes", $"The notes have at most {MaxNotesLength} characters.", MaxNotesLength);
        if (cloud.Crs is { } crs && !DrawingService.EpsgCode().IsMatch(crs))
            return new MercatorRefusal(400, "pointCloud.crs", "The coordinate system is an EPSG code, such as EPSG:31370.");
        return cloud.Unit is >= 1e-6 and <= 1e6 && cloud.Points is > 0 and <= MaxPoints && cloud.Fingerprint is { Length: > 0 and <= MaxFingerprintLength }
            && cloud.Files.Count is > 0 and <= MaxFiles && cloud.Files.All(f => f.Name is { Length: > 0 and <= MaxFileNameLength } && f.Points is >= 0 and <= MaxPoints)
            && cloud.Box is { } box && Range(box.MinX, box.MaxX) && Range(box.MinY, box.MaxY) && Range(box.MinZ, box.MaxZ)
            ? null
            : new MercatorRefusal(400, "pointCloud.shape", "What the browser says about the point cloud is not complete.");

        // Written this way round, so that what is no number doesn't pass.
        static bool Range(double low, double high) => low >= -1e12 && high <= 1e12 && low <= high;
    }

    internal static PointCloudState StateOf(PointCloud cloud) => new(
        cloud.Points,
        cloud.Crs,
        cloud.Unit,
        cloud.Box is { } b ? new(b.MinX, b.MinY, b.MinZ, b.MaxX, b.MaxY, b.MaxZ) : null,
        [.. cloud.Files.Select(f => new PointCloudFileState(f.Name, f.Points))],
        cloud.Fingerprint,
        cloud.Stored);

    /// <summary>
    /// <c>GET /api/mercator/point-clouds</c>: the fingerprints of the caller's clouds, so that a browser can throw away the points of those that are
    /// gone, and the clouds themselves (field notes PRD D55): <c>{ id, key, name, fingerprint, points, stored, tileBytes, slabs }</c>, where
    /// <c>stored</c> says that the tiles are on the server, whatever this browser has.
    /// </summary>
    public async Task<IResult> ListAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var mine = await OfAsync(session, userId, ct);
        return TypedResults.Ok(new
        {
            fingerprints = mine.Select(c => c.Fingerprint).Distinct(),
            clouds = mine.OrderBy(c => c.Name, StringComparer.Ordinal).Select(c => new
            {
                id = c.Id,
                key = ProjectService.KeyOfId(c.Id!),
                name = c.Name,
                fingerprint = c.Fingerprint,
                points = c.Points,
                stored = c.Stored,
                tileBytes = c.TileBytes,
                slabs = c.Slabs,
                cloud = StateOf(c),
            }),
        });
    }

    /// <summary>The most bytes a point makes of tiles (S30: 5.1 for a scan, 7.8 for a classified aerial cloud), for the room asked before they are made.</summary>
    internal const double MostBytesAPoint = 7.8;

    /// <summary>
    /// <c>POST /api/mercator/point-clouds/room</c> with <c>{ points }</c>: whether the tiles of so many points would fit the caller's storage and the disk
    /// (field notes PRD D55, D54), asked before they are made. 200 with the estimate, or the refusal of the storage or the disk.
    /// </summary>
    public async Task<IResult> RoomAsync(PointCloudRoomRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (request.Points is not (> 0 and <= MaxPoints)) return new MercatorRefusal(400, "pointCloud.shape", "What the browser says about the point cloud is not complete.").ToResult();
        var estimate = (long)Math.Ceiling(request.Points * MostBytesAPoint);
        if (await drawings.RoomRefusalAsync(userId, await drawings.StorageBytesAsync(userId, ct, fresh: true) + estimate, estimate, ct) is { } room)
            return room.ToResult();
        return TypedResults.Ok(new { bytes = estimate });
    }

    /// <summary>The caller's complete cloud <paramref name="key"/>: its document, or the answer to give.</summary>
    private async Task<(PointCloud? Cloud, IResult? Error)> StoredCloudAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return (null, TypedResults.Unauthorized());
        var cloud = await session.LoadAsync<PointCloud>(PointCloudSlabs.IdOf(key), ct);
        return cloud is { Stored: true } && cloud.CreatedBy == userId ? (cloud, null) : (null, TypedResults.NotFound());
    }

    /// <summary><c>GET /api/mercator/point-clouds/{key}/index</c>: the gzipped index of a stored cloud, what the browser kept of it with the tiles' slabs.</summary>
    public async Task<IResult> IndexAsync(string key, CancellationToken ct)
    {
        var (cloud, error) = await StoredCloudAsync(key, ct);
        if (cloud is null) return error!;
        var name = PointCloudSlabs.IndexFile;
        var length = await LengthOfAsync(cloud.Id!, name, ct);
        return length is null ? TypedResults.NotFound() : new StoredFileResult(files, files.EntityKey(cloud.Id!, name), name, "application/gzip", length.Value, EtagOf(cloud, name, length.Value), immutable: true);
    }

    /// <summary><c>GET /api/mercator/point-clouds/{key}/slabs/{number}</c>: a slab, whole or by <c>Range</c> (<see cref="StoredFileResult"/>).</summary>
    public async Task<IResult> SlabAsync(string key, int number, CancellationToken ct)
    {
        var (cloud, error) = await StoredCloudAsync(key, ct);
        if (cloud is null) return error!;
        if (number < 1 || number > cloud.Slabs) return TypedResults.NotFound();
        var name = PointCloudSlabs.Name(number);
        var length = await LengthOfAsync(cloud.Id!, name, ct);
        return length is null ? TypedResults.NotFound() : new StoredFileResult(files, files.EntityKey(cloud.Id!, name), name + ".bin", "application/octet-stream", length.Value, EtagOf(cloud, name, length.Value), immutable: true);
    }

    private async Task<long?> LengthOfAsync(string id, string name, CancellationToken ct)
    {
        // A store lists by the prefix of an entity, never by a whole key: an object store refuses that (PostgreSQL leg, PR #935).
        var key = files.EntityKey(id, name);
        await foreach (var item in files.ListAsync(files.EntityPrefix(id), ct)) if (item.Key == key) return item.Length;
        return null;
    }

    private static string EtagOf(PointCloud cloud, string name, long length)
        => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{cloud.Id}|{cloud.Fingerprint}|{name}|{length}")));

    /// <summary>The objects of a cloud's tiles, with its document gone or about to be: another store's objects are removed here, RavenDB's went with the document.</summary>
    public static async Task DeleteStoredAsync(IFileStore files, string id, CancellationToken ct)
    {
        var names = new List<string>();
        await foreach (var item in files.ListAsync(files.EntityPrefix(id), ct)) names.Add(item.Key);
        foreach (var name in names) await files.DeleteAsync(name, ct);
    }

    /// <summary><c>POST /api/mercator/point-clouds</c>: a cloud that a browser made tiles of becomes a document of the caller's.</summary>
    public async Task<IResult> CreateAsync(PointCloudRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var mine = await OfAsync(session, userId, ct);
        var max = quotas.Value.MaxPointClouds;
        if (mine.Count >= max)
            return new MercatorRefusal(409, "quota.pointClouds", $"You have {mine.Count} point clouds, the most allowed is {max}. Delete one first.", mine.Count, max).ToResult();

        var now = DateTimeOffset.UtcNow;
        var cloud = new PointCloud
        {
            Name = request.Name ?? string.Empty,
            Points = request.Points,
            Crs = request.Crs,
            Unit = request.Unit,
            Box = request.Box is { } b ? new() { MinX = b.MinX, MinY = b.MinY, MinZ = b.MinZ, MaxX = b.MaxX, MaxY = b.MaxY, MaxZ = b.MaxZ } : null,
            Files = (request.Files ?? []).ConvertAll(f => new PointCloudFile { Name = f.Name ?? string.Empty, Points = f.Points }),
            Fingerprint = request.Fingerprint ?? string.Empty,
            // The owner: what History stamps on what Spark stores; this write is not Spark's.
            CreatedBy = userId,
            ModifiedBy = userId,
            CreatedAt = now,
            ModifiedAt = now,
        };
        if (Check(cloud) is { } refusal) return refusal.ToResult();
        cloud.Name = CodeLibraryService.FreeName(cloud.Name, mine.Select(c => c.Name));
        await session.StoreAsync(cloud, ct);
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { id = cloud.Id, key = ProjectService.KeyOfId(cloud.Id!), name = cloud.Name });
    }
}

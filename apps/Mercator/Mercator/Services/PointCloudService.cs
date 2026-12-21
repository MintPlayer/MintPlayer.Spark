using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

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
    string Fingerprint);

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
        cloud.Fingerprint);

    /// <summary><c>GET /api/mercator/point-clouds</c>: the fingerprints of the caller's clouds, so that a browser can throw away the points of those that are gone.</summary>
    public async Task<IResult> ListAsync(CancellationToken ct)
        => access.UserId is { } userId
            ? TypedResults.Ok(new { fingerprints = (await OfAsync(session, userId, ct)).Select(c => c.Fingerprint).Distinct() })
            : TypedResults.Unauthorized();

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

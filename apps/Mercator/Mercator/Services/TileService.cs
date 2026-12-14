using Mercator.Entities;
using Microsoft.Net.Http.Headers;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// The tiles of a drawing's large scans for the viewer (annotation PRD D27): the state of a page's tiles, asking for them to be
/// made, and a tile. Whoever may read the drawing may read its tiles, and nobody else (D18, through
/// <see cref="DrawingFileService"/>); the tiles themselves are kept by <see cref="TileStore"/> and made by <see cref="TileWorker"/>.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class TileService
{
    [Inject] private readonly DrawingFileService drawingFiles;
    [Inject] private readonly TileStore tiles;
    [Inject] private readonly TileJobs jobs;

    private static string TileUrl(string drawingKey, string fileKey, int page)
        => $"{DrawingFileService.DownloadPath(drawingKey, fileKey)}/tiles/{page}/{{level}}/{{x}}/{{y}}";

    /// <summary>The manifest as the client reads it, with the URL to fill in for a tile.</summary>
    internal static object Shape(string drawingKey, string fileKey, int page, TileManifest manifest) => new
    {
        state = manifest.State,
        reason = manifest.Reason,
        page,
        width = manifest.Width,
        height = manifest.Height,
        tileSize = manifest.TileSize,
        format = manifest.Format,
        levels = manifest.Levels,
        progress = manifest.Progress,
        rowsRead = manifest.RowsRead,
        rows = manifest.Rows,
        tilesWritten = manifest.TilesWritten,
        tilesTotal = manifest.TilesTotal,
        orientation = manifest.Orientation,
        placement = manifest.Placement,
        pages = manifest.Pages,
        tileUrl = TileUrl(drawingKey, fileKey, page),
    };

    private static TileManifest Of(string state, int page, string? reason = null) => new() { State = state, Page = page, Reason = reason };

    /// <summary>
    /// <c>GET .../tiles/{page}</c>: what is known of the page's tiles, without starting anything. <c>none</c> when nobody asked yet.
    /// </summary>
    public async Task<IResult> GetManifestAsync(string key, string fileKey, int page, CancellationToken ct)
    {
        var (file, error) = await drawingFiles.LoadReadableFileAsync(key, fileKey, ct);
        if (file is null) return error!;
        if (page < 1) return TypedResults.NotFound();
        tiles.Touch(key);
        return TypedResults.Ok(Shape(key, fileKey, page, tiles.ReadManifest(key, fileKey, page) ?? Immediate(file, page) ?? Of(TileStates.None, page)));
    }

    /// <summary>A state that needs no job: a picture small enough to show whole, or a page a picture does not have.</summary>
    private TileManifest? Immediate(DrawingFile file, int page)
    {
        if (file.Kind != DrawingFile.KindImage) return null;
        if (page != 1) return Of(TileStates.NoSuchPage, page, "A picture has one page.");
        if ((long)file.Width * file.Height <= tiles.Options.MinTilePixels)
            return new TileManifest { State = TileStates.Small, Page = page, Width = file.Width, Height = file.Height, Reason = "The picture is small enough to show whole." };
        return null;
    }

    /// <summary>
    /// <c>POST .../tiles/{page}</c>: makes the page's tiles if they are not made or on their way, and answers their state. When
    /// the disk where tiles are kept is low, nothing is started and the answer is 503 <c>tiles.disk</c>: the viewer shows the
    /// scan at a reduced size and says so (D27).
    /// </summary>
    public async Task<IResult> EnsureAsync(string key, string fileKey, int page, CancellationToken ct)
    {
        var (file, error) = await drawingFiles.LoadReadableFileAsync(key, fileKey, ct);
        if (file is null) return error!;
        if (page < 1) return TypedResults.NotFound();
        var (manifest, refusal) = Start(key, fileKey, page, file, retryFailed: true);
        return refusal ?? TypedResults.Ok(Shape(key, fileKey, page, manifest!));
    }

    /// <summary>Starts the job unless the tiles are there or on their way. The manifest, or the refusal.</summary>
    private (TileManifest? Manifest, IResult? Refusal) Start(string key, string fileKey, int page, DrawingFile file, bool retryFailed)
    {
        if (Immediate(file, page) is { } immediate) return (immediate, null);
        tiles.Touch(key);
        var job = new TileJob(key, fileKey, page);
        var manifest = tiles.ReadManifest(key, fileKey, page);
        // A job that failed is tried again only when the viewer asks for it (POST), and not more than once a minute.
        var restart = manifest is null
            || (retryFailed && manifest.State is TileStates.Failed or TileStates.NoSpace && DateTimeOffset.UtcNow - manifest.UpdatedAt > TimeSpan.FromMinutes(1))
            || (manifest.State is TileStates.Ready && !tiles.TileExists(key, fileKey, page, 0, 0, 0))
            || (manifest.State is TileStates.Queued or TileStates.Running && !jobs.IsActive(job));
        if (!restart) return (manifest, null);

        // The scratch copy and the tiles, which take about as much as the file again.
        if (!tiles.HasRoom(file.Bytes * 2))
            return (null, new MercatorRefusal(503, "tiles.disk", "The server has too little disk space to prepare this picture, so it is shown at a reduced size.").ToResult());
        manifest = new TileManifest { State = TileStates.Queued, Page = page, TileSize = tiles.Options.TileSize };
        tiles.ClearTiles(key, fileKey, page);
        tiles.WriteManifest(key, fileKey, manifest);
        jobs.Enqueue(job);
        return (manifest, null);
    }

    /// <summary>
    /// <c>GET .../tiles/{page}/{level}/{x}/{y}</c>: a tile as WebP. A tile that is not made yet answers 202 with the state (and
    /// the job is started if there is none), a tile that cannot exist 404. "A tile that is gone makes them again" (D27).
    /// </summary>
    public async Task<IResult> GetTileAsync(string key, string fileKey, int page, int level, int x, int y, HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        var (file, error) = await drawingFiles.LoadReadableFileAsync(key, fileKey, ct);
        if (file is null) return error!;
        if (page < 1 || level < 0 || x < 0 || y < 0) return TypedResults.NotFound();
        tiles.Touch(key);

        var stream = tiles.OpenTile(key, fileKey, page, level, x, y);
        if (stream is not null)
        {
            var headers = httpContext.Response.Headers;
            headers.CacheControl = "private, max-age=86400";
            headers["Content-Security-Policy"] = SparkFileServing.ContentSecurityPolicy;
            var written = File.GetLastWriteTimeUtc(stream.Name);
            return TypedResults.Stream(stream, "image/webp", lastModified: new DateTimeOffset(written), entityTag: new EntityTagHeaderValue($"\"{written.Ticks:x}\""));
        }

        var manifest = tiles.ReadManifest(key, fileKey, page);
        if (manifest is not null && manifest.Levels.Count > 0)
        {
            // A tile that the picture has no place for.
            var at = manifest.Levels.FirstOrDefault(l => l.Level == level);
            if (at is null || x >= at.Columns || y >= at.Rows) return TypedResults.NotFound();
        }
        if (manifest?.State is TileStates.Unsupported or TileStates.TooLarge or TileStates.NotAPicture or TileStates.NoSuchPage or TileStates.Small)
            return TypedResults.NotFound();

        // Not made yet, or gone: start them if no job is on the way, and say how far it is.
        var (current, refusal) = Start(key, fileKey, page, file, retryFailed: false);
        if (refusal is not null) return refusal;
        if (current is { State: TileStates.Small or TileStates.NoSuchPage or TileStates.Failed or TileStates.NoSpace }) return TypedResults.NotFound();
        httpContext.Response.Headers.RetryAfter = "2";
        return TypedResults.Json(Shape(key, fileKey, page, current!), statusCode: StatusCodes.Status202Accepted);
    }
}

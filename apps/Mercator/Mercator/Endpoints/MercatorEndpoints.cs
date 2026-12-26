using System.Globalization;
using Mercator.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Extensions;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Endpoints;

// The editor's API under /api/mercator (docs/mercator_PRD.md D14), as generator endpoint classes
// (docs/endpoints_generator_completion_PRD.md R3). Each endpoint is a thin shell over DrawingService, which owns the
// rules. Every state-changing call needs the antiforgery header; saves are rate-limited per user (D29) on top of
// Spark's per-IP limiter for the prefix (MercatorRateLimits).

internal sealed class MercatorDrawingsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/drawings";
}

/// <summary>The metadata the endpoints share.</summary>
internal static class MercatorEndpoint
{
    private static readonly RequireAntiforgeryTokenAttribute Csrf = new(true);

    /// <summary>A state-changing call: the antiforgery header.</summary>
    public static RouteHandlerBuilder Mutation(RouteHandlerBuilder builder) => builder.WithMetadata(Csrf);

    /// <summary>A save: antiforgery plus the per-user save rate limit (D29).</summary>
    public static RouteHandlerBuilder Save(RouteHandlerBuilder builder) => Mutation(builder).RequireRateLimiting(MercatorRateLimits.SavePolicy);

    /// <summary>A viewer's read of a drawing's index or parts: the content budget (§5.19), not the shared one.</summary>
    public static RouteHandlerBuilder ContentRead(RouteHandlerBuilder builder) =>
        builder.WithMetadata(new SparkRateLimitBudgetAttribute(MercatorRateLimits.ContentBudget));

    /// <summary>A content save: up to 10,000 operations, each a whole entity.</summary>
    public static RouteHandlerBuilder ContentSave(RouteHandlerBuilder builder) => Save(builder).WithMetadata(new RequestSizeLimitAttribute(32L * 1024 * 1024));

    /// <summary>
    /// A raster drawn again after a save (§5.36): antiforgery and the content budget, not the save limit, since one save
    /// redraws a raster and its ancestors in every layout it reaches; a raster's bytes at most.
    /// </summary>
    public static RouteHandlerBuilder RasterWrite(RouteHandlerBuilder builder) =>
        ContentRead(Mutation(builder)).WithMetadata(new RequestSizeLimitAttribute(DrawingUploadHandler.MaxRasterBytes + 1));
}

/// <summary><c>POST /api/mercator/drawings</c>: a new, empty drawing for the caller.</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class CreateDrawingEndpoint : IPostEndpoint<CreateDrawingRequest>
{
    public static string Path => "";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly DrawingService drawings;

    public override Task<IResult> HandleAsync(CreateDrawingRequest request, CancellationToken cancellationToken)
        => drawings.CreateAsync(request, cancellationToken);
}

/// <summary>
/// <c>GET /api/mercator/drawings[?kind=Drawing|StyleDrawing]</c>: the caller's drawings, filtered by kind when it is given
/// (styles PRD D23), and the shared starter beside them (D46).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class ListDrawingsEndpoint : IGetEndpoint
{
    public static string Path => "";
    [QueryParam("kind")] public string? Kind { get; set; }
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.ListAsync(Kind, httpContext.RequestAborted);
}

/// <summary><c>GET /api/mercator/drawings/{key}</c>: a drawing with its whole content (S3).</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class GetDrawingEndpoint : IGetEndpoint
{
    public static string Path => "/{key}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.GetAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>PUT /api/mercator/drawings/{key}/meta</c>: name, coordinate system, vertical datum and linework mode.</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class UpdateDrawingEndpoint : IPutEndpoint<UpdateDrawingRequest>
{
    public static string Path => "/{key}/meta";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public override Task<IResult> HandleAsync(UpdateDrawingRequest request, CancellationToken cancellationToken)
        => drawings.UpdateAsync(Key, request, cancellationToken);
}

/// <summary><c>DELETE /api/mercator/drawings/{key}</c>: the drawing and its content, owner only.</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class DeleteDrawingEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.DeleteAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>PATCH /api/mercator/drawings/{key}/content</c>: operations, at a version (D12, D13).</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class ApplyOpsEndpoint : IPatchEndpoint<ApplyOpsRequest>
{
    public static string Path => "/{key}/content";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentSave(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public override Task<IResult> HandleAsync(ApplyOpsRequest request, CancellationToken cancellationToken)
        => drawings.ApplyAsync(Key, request, cancellationToken);
}

/// <summary><c>POST /api/mercator/drawings/{key}/lease</c>: takes or renews the editing lease for a tab (D4, §5.36).</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class TakeLeaseEndpoint : IPostEndpoint<LeaseRequest>
{
    public static string Path => "/{key}/lease";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Mutation(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public override Task<IResult> HandleAsync(LeaseRequest request, CancellationToken cancellationToken)
        => drawings.TakeLeaseAsync(Key, request, cancellationToken);
}

/// <summary><c>POST /api/mercator/drawings/{key}/lease/release</c>: lets a tab's editing lease go (D4, §5.36).</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class ReleaseLeaseEndpoint : IPostEndpoint<LeaseRequest>
{
    public static string Path => "/{key}/lease/release";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Mutation(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public override Task<IResult> HandleAsync(LeaseRequest request, CancellationToken cancellationToken)
        => drawings.ReleaseLeaseAsync(Key, request, cancellationToken);
}

/// <summary><c>POST /api/mercator/drawings/{key}/lease/request</c>: asks the holder to hand the editing lease over (D4, §5.36).</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class RequestLeaseEndpoint : IPostEndpoint<LeaseRequest>
{
    public static string Path => "/{key}/lease/request";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Mutation(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public override Task<IResult> HandleAsync(LeaseRequest request, CancellationToken cancellationToken)
        => drawings.RequestLeaseAsync(Key, request, cancellationToken);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/cells/{generation}/{cell}</c>: a cell's records, gzip'd as stored (D33, §5.14). An
/// import is no endpoint here: it is an upload session of kind <c>mercator.drawing</c> (D34, <see cref="DrawingUploadHandler"/>).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class GetCellEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/cells/{generation}/{cell}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Generation { get; set; } = "";
    [RouteParam] public string Cell { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.GetCellAsync(Key, Generation, Cell, httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/rasters/{generation}/{raster}/{image}</c>: one of a raster's images, <c>colour</c>
/// or <c>layer</c>, as stored (D33, §5.16).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class GetRasterEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/rasters/{generation}/{raster}/{image}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Generation { get; set; } = "";
    [RouteParam] public string Raster { get; set; } = "";
    [RouteParam] public string Image { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.GetRasterAsync(Key, Generation, Raster, Image, httpContext.RequestAborted);
}

/// <summary>
/// <c>PUT /api/mercator/drawings/{key}/rasters/{generation}/{raster}?version=&amp;count=&amp;colourBytes=</c>: a raster the
/// editor drew again after a save (D33, §5.36). The body is its two images, colour first; its content type is theirs.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class PutRasterEndpoint : IEndpoint
{
    public static string Path => "/{key}/rasters/{generation}/{raster}";
    public static IEnumerable<string> Methods => ["PUT"];
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.RasterWrite(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Generation { get; set; } = "";
    [RouteParam] public string Raster { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var request = httpContext.Request;
        var put = new RasterPut(
            Number(request.Query["version"]),
            Number(request.Query["count"]),
            Number(request.Query["colourBytes"]),
            request.ContentType?.Split(';')[0].Trim());
        return drawings.PutRasterAsync(Key, Generation, Raster, put, request.Body, httpContext.RequestAborted);
    }

    internal static long? Number(string? value) => long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : null;
}

/// <summary>
/// <c>DELETE /api/mercator/drawings/{key}/rasters/{generation}/{raster}?version=</c>: a raster whose node fell to T or
/// under after a save (D33, §5.36).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class DeleteRasterEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}/rasters/{generation}/{raster}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.RasterWrite(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Generation { get; set; } = "";
    [RouteParam] public string Raster { get; set; } = "";
    [QueryParam("version")] public string? Version { get; set; }
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => drawings.DeleteRasterAsync(Key, Generation, Raster, PutRasterEndpoint.Number(Version), httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/saves?since=</c>: the saves after a version of the content, for a tab that heard of them on the drawing's
/// live channel (<see cref="DrawingChannel"/>, docs/spark_live_channels_PRD.md §6.4): <c>{ saves: [{ version, origin, ops, cells, entityCount }] }</c>. 409 when they are not
/// all kept any more.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class DrawingSavesEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/saves";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [QueryParam("since")] public string? Since { get; set; }
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => drawings.SavesAsync(Key, PutRasterEndpoint.Number(Since), httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/files</c>: the drawing's pictures and PDFs (annotation PRD D17), for whoever may read it:
/// <c>{ files: [{ id, name, kind, contentType, bytes, sha256, width, height, createdAt, download }], storageBytes, maxStorageBytes }</c>. Nothing caps the number of files (D33).
/// Adding one is an upload session of kind <c>mercator.file</c> (<see cref="DrawingFileUploadHandler"/>).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class ListDrawingFilesEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/files";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingFileService files;

    public Task<IResult> HandleAsync(HttpContext httpContext) => files.ListAsync(Key, httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/image-setup</c>: the drawing's image zones, cameras and named exports (image export PRD D3, D4, 3D views PRD
/// D6–D9), for whoever may read it: <c>{ zones: [{ id, name, centre: { x, y }, width, height, angle }], cameras: [{ id, name, position: { x, y, z }, aim,
/// up, lens, width, height, background, scene }], exports: [{ id, name, format, rows: [{ width, height, source: { kind, id }, imageFormat }], clip, fps, loop, matte, hotspot }] }</c>.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class GetImageSetupEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/image-setup";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingImageSetupService setups;

    public Task<IResult> HandleAsync(HttpContext httpContext) => setups.GetAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>PUT /api/mercator/drawings/{key}/image-setup</c> with <c>{ zones, cameras, exports, revision }</c>: saves the lists whole, for whoever may edit the drawing. A 409 with what is stored when that is another revision.</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class SetImageSetupEndpoint : IPutEndpoint<ImageSetupRequest>
{
    public static string Path => "/{key}/image-setup";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingImageSetupService setups;

    public override Task<IResult> HandleAsync(ImageSetupRequest request, CancellationToken cancellationToken)
        => setups.SetAsync(Key, request, cancellationToken);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/files/{fileId}</c>: the file as it was sent, with <c>Range</c> and an ETag (D25). Never runs as a page.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class DownloadDrawingFileEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/files/{fileId}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string FileId { get; set; } = "";
    [Inject] private readonly DrawingFileService files;

    public Task<IResult> HandleAsync(HttpContext httpContext) => files.DownloadAsync(Key, FileId, httpContext.RequestAborted);
}

/// <summary><c>DELETE /api/mercator/drawings/{key}/files/{fileId}</c>: the file and its tiles, for whoever may edit the drawing.</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class DeleteDrawingFileEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}/files/{fileId}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string FileId { get; set; } = "";
    [Inject] private readonly DrawingFileService files;

    public Task<IResult> HandleAsync(HttpContext httpContext) => files.DeleteAsync(Key, FileId, httpContext.RequestAborted);
}

/// <summary>
/// <c>POST /api/mercator/drawings/{key}/files/copy</c> with <c>{ fromDrawing, fileId }</c>: copies a file of another drawing the caller
/// may read into this one (D24, a sheet template's logo). Answers <c>{ file }</c>.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class CopyDrawingFileEndpoint : IPostEndpoint<CopyFileRequest>
{
    public static string Path => "/{key}/files/copy";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingFileService files;

    public override Task<IResult> HandleAsync(CopyFileRequest request, CancellationToken cancellationToken)
        => files.CopyAsync(Key, request, cancellationToken);
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/files/{fileId}/tiles/{page}</c>: the state of the tiles of a picture (page 1) or a PDF page, with
/// their levels and progress (D27). Starts nothing.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class GetTilesEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/files/{fileId}/tiles/{page}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string FileId { get; set; } = "";
    [RouteParam] public string Page { get; set; } = "";
    [Inject] private readonly TileService tiles;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => PutRasterEndpoint.Number(Page) is { } page and <= int.MaxValue
            ? tiles.GetManifestAsync(Key, FileId, (int)page, httpContext.RequestAborted)
            : Task.FromResult<IResult>(TypedResults.NotFound());
}

/// <summary>
/// <c>POST /api/mercator/drawings/{key}/files/{fileId}/tiles/{page}</c>: makes the tiles if they are not made or on their way, and answers
/// their state. 503 <c>tiles.disk</c> when the server's disk is low (D27).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class MakeTilesEndpoint : IEndpoint
{
    public static string Path => "/{key}/files/{fileId}/tiles/{page}";
    public static IEnumerable<string> Methods => ["POST"];
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(MercatorEndpoint.Mutation(builder));
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string FileId { get; set; } = "";
    [RouteParam] public string Page { get; set; } = "";
    [Inject] private readonly TileService tiles;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => PutRasterEndpoint.Number(Page) is { } page and <= int.MaxValue
            ? tiles.EnsureAsync(Key, FileId, (int)page, httpContext.RequestAborted)
            : Task.FromResult<IResult>(TypedResults.NotFound());
}

/// <summary>
/// <c>GET /api/mercator/drawings/{key}/files/{fileId}/tiles/{page}/{level}/{x}/{y}</c>: a WebP tile of 512 pixels at most. 202 with the state
/// while it is not made yet, which also starts the job when none is on its way (D27).
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class GetTileEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/files/{fileId}/tiles/{page}/{level}/{x}/{y}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string FileId { get; set; } = "";
    [RouteParam] public string Page { get; set; } = "";
    [RouteParam] public string Level { get; set; } = "";
    [RouteParam] public string X { get; set; } = "";
    [RouteParam] public string Y { get; set; } = "";
    [Inject] private readonly TileService tiles;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var numbers = new[] { Page, Level, X, Y }.Select(PutRasterEndpoint.Number).ToArray();
        // A name that is no number, or one past what a picture can have, is no tile.
        return numbers.Any(n => n is null or > 99_999)
            ? Task.FromResult<IResult>(TypedResults.NotFound())
            : tiles.GetTileAsync(Key, FileId, (int)numbers[0]!, (int)numbers[1]!, (int)numbers[2]!, (int)numbers[3]!, httpContext);
    }
}

internal sealed class MercatorModelsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/models";
}

/// <summary>
/// <c>GET /api/mercator/models/{id}</c>: a library footprint's 3D model (STEP) from the mirror (#876, D29), by the id the pack gives it
/// (<c>model.sha256</c>: 64 hex digits for LibrePCB's, 40 for KiCad's). 200 with the file, which never changes (immutable); 202
/// <c>{"state":"downloading"}</c> with Retry-After while the mirror has not got it yet (and a KiCad model's first request starts the
/// fetch); 503 <c>{"state":"unavailable"}</c> when it cannot (no folder, a full disk, a failed download); 404 for an id the packs do not name.
/// 401 without a sign-in, before the mirror is asked: asking is what fetches a KiCad model, and only a signed-in user copies parts.
/// </summary>
[MemberOf<MercatorModelsGroup>]
internal sealed partial class GetModelEndpoint : IGetEndpoint
{
    public static string Path => "/{id}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Id { get; set; } = "";
    [Inject] private readonly ModelStore models;
    [Inject] private readonly ISparkCurrentPrincipal currentUser;

    public Task<IResult> HandleAsync(HttpContext httpContext)
    {
        if (!currentUser.IsAuthenticated || currentUser.Id is null) return Task.FromResult<IResult>(TypedResults.Unauthorized());
        var id = Id.ToLowerInvariant();
        switch (models.StateOf(id))
        {
            case ModelState.Ready:
                httpContext.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
                return Task.FromResult<IResult>(TypedResults.PhysicalFile(models.PathOf(id)!, "model/step"));
            case ModelState.Downloading:
                httpContext.Response.Headers.RetryAfter = "5";
                return Task.FromResult<IResult>(TypedResults.Json(new ModelStateAnswer("downloading"), statusCode: StatusCodes.Status202Accepted));
            case ModelState.Unavailable:
                return Task.FromResult<IResult>(TypedResults.Json(new ModelStateAnswer("unavailable"), statusCode: StatusCodes.Status503ServiceUnavailable));
            default:
                return Task.FromResult<IResult>(TypedResults.NotFound());
        }
    }
}

/// <summary>What the model endpoint says when it has no file to send.</summary>
internal sealed record ModelStateAnswer(string State);

/// <summary>The account's own fonts and pen tables (annotation PRD D2, D15).</summary>
internal sealed class MercatorAssetsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/assets";
}

/// <summary>
/// <c>GET /api/mercator/assets</c>: <c>{ assets: [{ id, name, kind: font|shx|ctb|stb, bytes, sha256, createdAt, download }], storageBytes,
/// maxStorageBytes }</c>, the caller's only.
/// </summary>
[MemberOf<MercatorAssetsGroup>]
internal sealed partial class ListAssetsEndpoint : IGetEndpoint
{
    public static string Path => "";
    [Inject] private readonly MercatorAssetService assets;

    public Task<IResult> HandleAsync(HttpContext httpContext) => assets.ListAsync(httpContext.RequestAborted);
}

/// <summary>
/// <c>POST /api/mercator/assets?name=</c>: the body is the font or pen table (<c>application/octet-stream</c>). Answers <c>{ asset }</c>;
/// 415 <c>asset.type</c>, 413 <c>asset.size</c> or <c>quota.storage</c>, 409 <c>asset.exists</c>.
/// </summary>
[MemberOf<MercatorAssetsGroup>]
internal sealed partial class UploadAssetEndpoint : IPostEndpoint<Stream>
{
    public static string Path => "";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
    {
        var max = services.GetRequiredService<IOptions<MercatorQuotas>>().Value;
        MercatorEndpoint.Save(builder).WithMetadata(new RequestSizeLimitAttribute(Math.Max(max.MaxFontBytes, Math.Max(max.MaxShxBytes, max.MaxPenTableBytes)) + 1));
    }
    [QueryParam("name")] public string? Name { get; set; }
    [Inject] private readonly MercatorAssetService assets;

    // The body is the file itself, not JSON: it is handed on as the stream it is, and the service reads it under its own cap.
    protected override ValueTask<Stream?> BindRequestAsync(HttpContext context) => new(context.Request.Body);

    public override Task<IResult> HandleAsync(Stream request, CancellationToken cancellationToken) => assets.UploadAsync(Name, request, cancellationToken);
}

/// <summary><c>GET /api/mercator/assets/{id}</c>: the file as it was sent, an attachment.</summary>
[MemberOf<MercatorAssetsGroup>]
internal sealed partial class DownloadAssetEndpoint : IGetEndpoint
{
    public static string Path => "/{id}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Id { get; set; } = "";
    [Inject] private readonly MercatorAssetService assets;

    public Task<IResult> HandleAsync(HttpContext httpContext) => assets.DownloadAsync(Id, httpContext.RequestAborted);
}

/// <summary><c>DELETE /api/mercator/assets/{id}</c>.</summary>
[MemberOf<MercatorAssetsGroup>]
internal sealed partial class DeleteAssetEndpoint : IDeleteEndpoint
{
    public static string Path => "/{id}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Id { get; set; } = "";
    [Inject] private readonly MercatorAssetService assets;

    public Task<IResult> HandleAsync(HttpContext httpContext) => assets.DeleteAsync(Id, httpContext.RequestAborted);
}

/// <summary>The caller's drawing library: its folders and where each drawing is filed (docs/mercator_drawing_folders_PRD.md).</summary>
internal sealed class MercatorLibraryGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/library";
}

/// <summary>
/// <c>POST /api/mercator/library/move</c>: a paste of cut folders and drawings, or a drag, into one of the caller's folders
/// or the top level (S5, D5). Spark's own saves never move a folder; this is the one way.
/// </summary>
[MemberOf<MercatorLibraryGroup>]
internal sealed partial class MoveLibraryItemsEndpoint : IPostEndpoint<MoveRequest>
{
    public static string Path => "/move";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly FolderService folders;

    public override Task<IResult> HandleAsync(MoveRequest request, CancellationToken cancellationToken)
        => folders.MoveAsync(request, cancellationToken);
}

/// <summary>
/// <c>GET /api/mercator/library/pcb-usage</c>: how many symbols, footprints and components the caller has and may have
/// (docs/mercator_pcb_PRD.md D24, §5.4 L8), so a copy or an import that does not fit is refused before it starts.
/// </summary>
[MemberOf<MercatorLibraryGroup>]
internal sealed partial class PcbUsageEndpoint : IGetEndpoint
{
    public static string Path => "/pcb-usage";
    [Inject] private readonly PcbComponentService components;

    public Task<IResult> HandleAsync(HttpContext httpContext) => components.UsageAsync(httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/library/component-versions</c>: the built-in version each of the caller's copied components stands at
/// (docs/mercator_pcb_followups_PRD.md D28), so the parts page can say when the library has a newer one.
/// </summary>
[MemberOf<MercatorLibraryGroup>]
internal sealed partial class ComponentVersionsEndpoint : IGetEndpoint
{
    public static string Path => "/component-versions";
    [Inject] private readonly PcbComponentService components;

    public Task<IResult> HandleAsync(HttpContext httpContext) => components.VersionsAsync(httpContext.RequestAborted);
}

/// <summary>The caller's projects (docs/mercator_pcb_PRD.md D21): what the project page reads and changes beside Spark's own saves.</summary>
internal sealed class MercatorProjectsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/projects";
}

/// <summary>
/// <c>GET /api/mercator/projects/{key}</c>: a project's members by kind and the links its drawings hold, with their state
/// (§5.8 J3). Metadata only: the server never reads a drawing's content (D32).
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class GetProjectEndpoint : IGetEndpoint
{
    public static string Path => "/{key}";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly ProjectService projects;

    public Task<IResult> HandleAsync(HttpContext httpContext) => projects.OverviewAsync(Key, httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/projects/around?drawings=key,key</c>, or <c>?kind=PcbDesign</c>: the projects and the linked drawings of each of these drawings,
/// for the editor and the lists (docs/mercator_multi_board_PRD.md D30).
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class AroundDrawingsEndpoint : IGetEndpoint
{
    public static string Path => "/around";
    [QueryParam("drawings")] public string? Drawings { get; set; }
    [QueryParam("kind")] public string? Kind { get; set; }
    [Inject] private readonly ProjectService projects;

    public Task<IResult> HandleAsync(HttpContext httpContext) => projects.AroundAsync(Drawings, Kind, httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/projects/{key}/candidates?type=drawing|component|codeLibrary|pointCloud[&amp;kind=Drawing|StyleDrawing|PcbDesign|PcbSymbol|PcbFootprint]</c>:
/// the caller's documents that the project does not list yet, for its Add picker.
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class ListProjectCandidatesEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/candidates";
    [RouteParam] public string Key { get; set; } = "";
    [QueryParam("type")] public string? Type { get; set; }
    [QueryParam("kind")] public string? Kind { get; set; }
    [Inject] private readonly ProjectService projects;

    public Task<IResult> HandleAsync(HttpContext httpContext) => projects.CandidatesAsync(Key, Type, Kind, httpContext.RequestAborted);
}

/// <summary>
/// <c>POST /api/mercator/projects/{key}/members</c> with <c>{ add: [{ type, id }], remove: [{ type, id }] }</c>: adds documents to
/// the project and takes others out. Removing deletes nothing.
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class ChangeProjectMembersEndpoint : IPostEndpoint<ProjectMembersRequest>
{
    public static string Path => "/{key}/members";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly ProjectService projects;

    public override Task<IResult> HandleAsync(ProjectMembersRequest request, CancellationToken cancellationToken)
        => projects.ChangeMembersAsync(Key, request, cancellationToken);
}

/// <summary>
/// <c>POST /api/mercator/projects/{key}/places</c> with <c>{ places: [{ unit, x, y, z, turn }] }</c>: where things stand in the project's 3D view
/// (docs/mercator_multi_board_PRD.md D36).
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class SetProjectPlacesEndpoint : IPostEndpoint<ProjectPlacesRequest>
{
    public static string Path => "/{key}/places";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly ProjectService projects;

    public override Task<IResult> HandleAsync(ProjectPlacesRequest request, CancellationToken cancellationToken)
        => projects.SetPlacesAsync(Key, request, cancellationToken);
}

/// <summary>
/// <c>POST /api/mercator/projects/{key}/origin</c> with <c>{ origin: { crs, x, y, z } }</c>: the point that lies at 0 in the project's 3D view
/// (docs/mercator_3d_views_PRD.md D27).
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class SetProjectOriginEndpoint : IPostEndpoint<ProjectOriginRequest>
{
    public static string Path => "/{key}/origin";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly ProjectService projects;

    public override Task<IResult> HandleAsync(ProjectOriginRequest request, CancellationToken cancellationToken)
        => projects.SetOriginAsync(Key, request, cancellationToken);
}

/// <summary><c>GET /api/mercator/projects/{key}/image-setup</c>: the project's own cameras and named exports (docs/mercator_3d_views_PRD.md D9), as a drawing's.</summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class GetProjectImageSetupEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/image-setup";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingImageSetupService setups;

    public Task<IResult> HandleAsync(HttpContext httpContext) => setups.GetOfProjectAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>PUT /api/mercator/projects/{key}/image-setup</c> with <c>{ zones: [], cameras, exports, revision }</c>: saves the lists whole, as a drawing's.</summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class SetProjectImageSetupEndpoint : IPutEndpoint<ImageSetupRequest>
{
    public static string Path => "/{key}/image-setup";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingImageSetupService setups;

    public override Task<IResult> HandleAsync(ImageSetupRequest request, CancellationToken cancellationToken)
        => setups.SetOfProjectAsync(Key, request, cancellationToken);
}

/// <summary>
/// <c>POST /api/mercator/projects/beside</c> with <c>{ drawing, beside }</c>, two drawings by id: puts the one in every project of the
/// other, or in a new one named after it (docs/mercator_command_ui_PRD.md D56).
/// </summary>
[MemberOf<MercatorProjectsGroup>]
internal sealed partial class PutBesideEndpoint : IPostEndpoint<ProjectBesideRequest>
{
    public static string Path => "/beside";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly ProjectService projects;

    public override Task<IResult> HandleAsync(ProjectBesideRequest request, CancellationToken cancellationToken)
        => projects.PutBesideAsync(request, cancellationToken);
}

/// <summary>The starter style drawing (docs/mercator_styles_symbols_PRD.md D46, S10): read by everyone, copied by users.</summary>
internal sealed class MercatorStarterGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/starter";
}

/// <summary><c>GET /api/mercator/starter</c>: the starter's key, name and source, for anyone, anonymous visitors included.</summary>
[MemberOf<MercatorStarterGroup>]
internal sealed partial class GetStarterEndpoint : IGetEndpoint
{
    public static string Path => "";

    public Task<IResult> HandleAsync(HttpContext httpContext) => Task.FromResult<IResult>(TypedResults.Ok(DrawingService.StarterInfo()));
}

/// <summary>
/// <c>GET /api/mercator/starter/source</c>: the starter's DXF, for anyone. Its ETag is its version, so a client keeps it.
/// The browser converts it in memory to show the starter, and into the user's own style drawing to copy it (S10).
/// </summary>
[MemberOf<MercatorStarterGroup>]
internal sealed partial class GetStarterSourceEndpoint : IGetEndpoint
{
    public static string Path => "/source";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);

    public Task<IResult> HandleAsync(HttpContext httpContext) => Task.FromResult(DrawingService.StarterSource());
}

/// <summary>
/// <c>POST /api/mercator/starter/copy</c>: "Copy to my style drawings". Makes the caller's own, empty style drawing under
/// the quotas (409 <c>quota.drawings</c>, 413 <c>quota.storage</c>); the browser then imports the source into it.
/// </summary>
[MemberOf<MercatorStarterGroup>]
internal sealed partial class CopyStarterEndpoint : IEndpoint
{
    public static string Path => "/copy";
    public static IEnumerable<string> Methods => ["POST"];
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.CopyStarterAsync(httpContext.RequestAborted);
}

/// <summary>The code libraries, as the import of points reads them (docs/mercator_surveying_PRD.md D13, D32).</summary>
internal sealed class MercatorCodeLibrariesGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/code-libraries";
}

/// <summary><c>GET /api/mercator/code-libraries</c>: the caller's, then the starters; a visitor reads the starters.</summary>
[MemberOf<MercatorCodeLibrariesGroup>]
internal sealed partial class ListCodeLibrariesEndpoint : IGetEndpoint
{
    public static string Path => "";
    [Inject] private readonly CodeLibraryService libraries;

    public Task<IResult> HandleAsync(HttpContext httpContext) => libraries.ListAsync(httpContext.RequestAborted);
}

/// <summary><c>POST /api/mercator/code-libraries</c>: a library read from a <c>.fxl</c> or <c>.CDF</c> becomes the caller's (D14).</summary>
[MemberOf<MercatorCodeLibrariesGroup>]
internal sealed partial class CreateCodeLibraryEndpoint : IPostEndpoint<CodeLibraryRequest>
{
    public static string Path => "";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly CodeLibraryService libraries;

    public override Task<IResult> HandleAsync(CodeLibraryRequest request, CancellationToken cancellationToken)
        => libraries.CreateAsync(request, cancellationToken);
}

/// <summary><c>POST /api/mercator/code-libraries/features</c>: adds codes to a library of the caller's (D18).</summary>
[MemberOf<MercatorCodeLibrariesGroup>]
internal sealed partial class AddCodeFeaturesEndpoint : IPostEndpoint<CodeFeaturesRequest>
{
    public static string Path => "/features";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly CodeLibraryService libraries;

    public override Task<IResult> HandleAsync(CodeFeaturesRequest request, CancellationToken cancellationToken)
        => libraries.AddFeaturesAsync(request, cancellationToken);
}

/// <summary>What is known of the caller's point clouds (docs/mercator_point_clouds_PRD.md D1, D2). No request has a point in it.</summary>
internal sealed class MercatorPointCloudsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/point-clouds";
}

/// <summary><c>GET /api/mercator/point-clouds</c>: the fingerprints of the caller's clouds, so that a browser can throw away the points of those that are gone.</summary>
[MemberOf<MercatorPointCloudsGroup>]
internal sealed partial class ListPointCloudsEndpoint : IGetEndpoint
{
    public static string Path => "";
    [Inject] private readonly PointCloudService clouds;

    public Task<IResult> HandleAsync(HttpContext httpContext) => clouds.ListAsync(httpContext.RequestAborted);
}

/// <summary><c>POST /api/mercator/point-clouds</c>: a cloud that a browser made tiles of becomes a document of the caller's.</summary>
[MemberOf<MercatorPointCloudsGroup>]
internal sealed partial class CreatePointCloudEndpoint : IPostEndpoint<PointCloudRequest>
{
    public static string Path => "";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly PointCloudService clouds;

    public override Task<IResult> HandleAsync(PointCloudRequest request, CancellationToken cancellationToken)
        => clouds.CreateAsync(request, cancellationToken);
}

/// <summary>
/// <c>POST /api/mercator/point-clouds/room</c> with <c>{ points }</c>: whether the tiles of that many points would fit, before they are made (field notes
/// PRD D55). 200 <c>{ bytes }</c> with the estimate, or the refusal of the storage or the disk with the room it needs.
/// </summary>
[MemberOf<MercatorPointCloudsGroup>]
internal sealed partial class PointCloudRoomEndpoint : IPostEndpoint<PointCloudRoomRequest>
{
    public static string Path => "/room";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Save(builder);
    [Inject] private readonly PointCloudService clouds;

    public override Task<IResult> HandleAsync(PointCloudRoomRequest request, CancellationToken cancellationToken)
        => clouds.RoomAsync(request, cancellationToken);
}

/// <summary>
/// <c>GET /api/mercator/point-clouds/{key}/index</c>: the gzipped index of a cloud whose tiles are on the server (field notes PRD D55), for its owner. Never
/// changes, so it is cached for good.
/// </summary>
[MemberOf<MercatorPointCloudsGroup>]
internal sealed partial class GetPointCloudIndexEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/index";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly PointCloudService clouds;

    public Task<IResult> HandleAsync(HttpContext httpContext) => clouds.IndexAsync(Key, httpContext.RequestAborted);
}

/// <summary>
/// <c>GET /api/mercator/point-clouds/{key}/slabs/{number}</c>: a slab of at most 4 MB, with <c>Range</c> and an ETag (field notes PRD D55), for the cloud's
/// owner. Never changes, so it is cached for good.
/// </summary>
[MemberOf<MercatorPointCloudsGroup>]
internal sealed partial class GetPointCloudSlabEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/slabs/{number}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Number { get; set; } = "";
    [Inject] private readonly PointCloudService clouds;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => int.TryParse(Number, NumberStyles.None, CultureInfo.InvariantCulture, out var number)
            ? clouds.SlabAsync(Key, number, httpContext.RequestAborted)
            : Task.FromResult<IResult>(TypedResults.NotFound());
}

/// <summary>The caller's settings (docs/mercator_PRD.md D11, §5.42).</summary>
internal sealed class MercatorSettingsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/settings";
}

/// <summary><c>GET /api/mercator/settings</c>: the caller's settings; the LINK mode a drawing without one takes is linked when never set.</summary>
[MemberOf<MercatorSettingsGroup>]
internal sealed partial class GetUserSettingsEndpoint : IGetEndpoint
{
    public static string Path => "";
    [Inject] private readonly MercatorUserSettingsService settings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => settings.GetAsync(httpContext.RequestAborted);
}

/// <summary><c>PUT /api/mercator/settings</c>: changes the caller's settings; a member left out stays as it is.</summary>
[MemberOf<MercatorSettingsGroup>]
internal sealed partial class SetUserSettingsEndpoint : IPutEndpoint<UserSettingsRequest>
{
    public static string Path => "";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Mutation(builder);
    [Inject] private readonly MercatorUserSettingsService settings;

    public override Task<IResult> HandleAsync(UserSettingsRequest request, CancellationToken cancellationToken)
        => settings.SetAsync(request, cancellationToken);
}

/// <summary>Who makes circuit boards, beside the makers' own pages (docs/mercator_pcb_capabilities_PRD.md C-D7).</summary>
internal sealed class MercatorPcbMakersGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/pcb-makers";
}

/// <summary><c>PUT /api/mercator/pcb-makers/myself</c>: what the caller can do who makes their own boards; answers <c>{ id }</c>, the maker they are.</summary>
[MemberOf<MercatorPcbMakersGroup>]
internal sealed partial class SetPcbMyselfEndpoint : IPutEndpoint<PcbMyselfRequest>
{
    public static string Path => "/myself";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Mutation(builder);
    [Inject] private readonly PcbMakerService makers;
    [Inject] private readonly MercatorAccess access;

    public override async Task<IResult> HandleAsync(PcbMyselfRequest request, CancellationToken cancellationToken)
        => access.UserId is { } userId ? await makers.MyselfAsync(userId, request, cancellationToken) : TypedResults.Unauthorized();
}

/// <summary>The bell's announcement of a new version of the legal texts (docs/mercator_leftovers_PRD.md D31).</summary>
internal sealed class MercatorLegalNoticeGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/legal-notice";
}

/// <summary>
/// <c>POST /api/mercator/legal-notice</c>: the shell posts it whenever it becomes signed in. The caller's account is told once
/// about the current version of the terms and the privacy policy, unless it was made under that version; answers
/// <c>{ delivered }</c>, 0 or 1.
/// </summary>
[MemberOf<MercatorLegalNoticeGroup>]
internal sealed partial class DeliverLegalNoticeEndpoint : IEndpoint
{
    public static string Path => "";
    public static IEnumerable<string> Methods => ["POST"];
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.Mutation(builder);
    [Inject] private readonly MercatorLegalNoticeService notices;
    [Inject] private readonly MercatorAccess access;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
        => access.UserId is null
            ? TypedResults.Unauthorized()
            : TypedResults.Ok(new { delivered = await notices.DeliverAsync(httpContext.RequestAborted) });
}

/// <summary>The administrator's reads of "didn't open right" reports (docs/mercator_PRD.md §5.28).</summary>
internal sealed class MercatorReportsGroup : IEndpointGroup
{
    public static string Prefix => "/api/mercator/reports";
}

/// <summary><c>GET /api/mercator/reports/{key}/file</c>: a report's file, for the administrator only (anyone else: 404).</summary>
[MemberOf<MercatorReportsGroup>]
internal sealed partial class DownloadReportEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/file";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentRead(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly ImportReportService reports;

    public Task<IResult> HandleAsync(HttpContext httpContext) => reports.DownloadAsync(Key, httpContext);
}

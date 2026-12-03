using Mercator.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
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

/// <summary><c>GET /api/mercator/drawings</c>: the caller's drawings.</summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class ListDrawingsEndpoint : IGetEndpoint
{
    public static string Path => "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext) => drawings.ListAsync(httpContext.RequestAborted);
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
/// <c>GET /api/mercator/drawings/{key}/live</c>: a WebSocket that receives every saved batch of operations on the
/// drawing (D4, S3). Spark's middleware refuses a cross-origin upgrade; the owner check is the same as for a load.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class LiveDrawingEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/live";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly DrawingChannels channels;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        if (!httpContext.WebSockets.IsWebSocketRequest) return TypedResults.BadRequest();
        var (drawing, error) = await drawings.LoadOwnedAsync(Key, httpContext.RequestAborted);
        if (drawing is null) return error!;
        using var socket = await httpContext.WebSockets.AcceptWebSocketAsync();
        await channels.RunAsync(Key, socket, httpContext.RequestAborted);
        return TypedResults.Empty;
    }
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

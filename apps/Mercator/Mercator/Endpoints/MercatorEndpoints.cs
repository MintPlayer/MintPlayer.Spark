using Mercator.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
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

    /// <summary>A content save: up to 10,000 operations, each a whole entity.</summary>
    public static RouteHandlerBuilder ContentSave(RouteHandlerBuilder builder) => Save(builder).WithMetadata(new RequestSizeLimitAttribute(32L * 1024 * 1024));

    /// <summary>
    /// A whole content (an import): the request decompression holds the decompressed body to this limit, and Kestrel the
    /// body as sent (D13, D32).
    /// </summary>
    public static RouteHandlerBuilder ContentReplace(RouteHandlerBuilder builder, IServiceProvider services)
        => Save(builder).WithMetadata(new RequestSizeLimitAttribute(services.GetRequiredService<IOptions<MercatorQuotas>>().Value.MaxImportBytes));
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
/// <c>PUT /api/mercator/drawings/{key}/content</c>: the whole content (an import), at a version. The body is read as it
/// streams (<see cref="DrawingService.ReplaceAsync"/>), gzip'd with <c>Content-Encoding: gzip</c>.
/// </summary>
[MemberOf<MercatorDrawingsGroup>]
internal sealed partial class ReplaceContentEndpoint : IPutEndpoint
{
    public static string Path => "/{key}/content";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MercatorEndpoint.ContentReplace(builder, services);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly DrawingService drawings;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => drawings.ReplaceAsync(Key, httpContext.Request.Body, httpContext.RequestAborted);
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

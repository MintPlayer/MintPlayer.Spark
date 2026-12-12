using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

namespace MintPlayer.Spark.EditorHosting;

// The snapshot endpoints (docs/mercator_PRD.md §5.44), as generator endpoint classes. Each sits under the host's own
// document route, which the host names in EditorSnapshotOptions.RoutePrefix and GetPath reads when the routes are mapped;
// Path is the route that ships when the host names none. Each is a thin shell over EditorSnapshotService, which owns
// the rules.

/// <summary>The routes and metadata the snapshot endpoints share.</summary>
internal static class EditorSnapshotRoutes
{
    private static readonly RequireAntiforgeryTokenAttribute Csrf = new(true);

    public const string Snapshots = EditorSnapshotOptions.DefaultRoutePrefix + "/{key}/snapshots";
    public const string Snapshot = Snapshots + "/{id}";

    /// <summary>The configured prefix, with <paramref name="suffix"/> (the part after the default prefix).</summary>
    public static string PathFor(IServiceProvider services, string suffix)
        => Options(services).RoutePrefix.TrimEnd('/') + suffix[EditorSnapshotOptions.DefaultRoutePrefix.Length..];

    /// <summary>The antiforgery header for a change, then the host's own metadata (its rate limits).</summary>
    public static void Configure(RouteHandlerBuilder builder, IServiceProvider services, bool mutation)
    {
        if (mutation) builder.WithMetadata(Csrf);
        Options(services).ConfigureEndpoint?.Invoke(builder);
    }

    private static EditorSnapshotOptions Options(IServiceProvider services)
        => services.GetRequiredService<IOptions<EditorSnapshotOptions>>().Value;
}

/// <summary><c>GET {prefix}/{key}/snapshots</c>: the document's snapshots, newest first.</summary>
internal sealed partial class ListEditorSnapshots : IGetEndpoint
{
    public static string Path => EditorSnapshotRoutes.Snapshots;
    static string? IEndpointBase.GetPath(IServiceProvider services) => EditorSnapshotRoutes.PathFor(services, Path);
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => EditorSnapshotRoutes.Configure(builder, services, mutation: false);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly EditorSnapshotService snapshots;

    public Task<IResult> HandleAsync(HttpContext httpContext) => snapshots.ListAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>POST {prefix}/{key}/snapshots</c>: takes one: <c>{ name, origin }</c>.</summary>
internal sealed partial class TakeEditorSnapshot : IPostEndpoint<TakeSnapshotRequest>
{
    public static string Path => EditorSnapshotRoutes.Snapshots;
    static string? IEndpointBase.GetPath(IServiceProvider services) => EditorSnapshotRoutes.PathFor(services, Path);
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => EditorSnapshotRoutes.Configure(builder, services, mutation: true);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly EditorSnapshotService snapshots;

    public override Task<IResult> HandleAsync(TakeSnapshotRequest request, CancellationToken cancellationToken)
        => snapshots.TakeAsync(Key, request, cancellationToken);
}

/// <summary><c>PUT {prefix}/{key}/snapshots/{id}</c>: renames one: <c>{ name }</c>.</summary>
internal sealed partial class RenameEditorSnapshot : IPutEndpoint<RenameSnapshotRequest>
{
    public static string Path => EditorSnapshotRoutes.Snapshot;
    static string? IEndpointBase.GetPath(IServiceProvider services) => EditorSnapshotRoutes.PathFor(services, Path);
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => EditorSnapshotRoutes.Configure(builder, services, mutation: true);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Id { get; set; } = "";
    [Inject] private readonly EditorSnapshotService snapshots;

    public override Task<IResult> HandleAsync(RenameSnapshotRequest request, CancellationToken cancellationToken)
        => snapshots.RenameAsync(Key, Id, request, cancellationToken);
}

/// <summary>
/// <c>POST {prefix}/{key}/snapshots/{id}/restore</c>: restores one, after taking the current state as an automatic
/// snapshot: <c>{ origin }</c>.
/// </summary>
internal sealed partial class RestoreEditorSnapshot : IPostEndpoint<RestoreSnapshotRequest>
{
    public static string Path => EditorSnapshotRoutes.Snapshot + "/restore";
    static string? IEndpointBase.GetPath(IServiceProvider services) => EditorSnapshotRoutes.PathFor(services, Path);
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => EditorSnapshotRoutes.Configure(builder, services, mutation: true);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Id { get; set; } = "";
    [Inject] private readonly EditorSnapshotService snapshots;

    public override Task<IResult> HandleAsync(RestoreSnapshotRequest request, CancellationToken cancellationToken)
        => snapshots.RestoreAsync(Key, Id, request, cancellationToken);
}

/// <summary><c>DELETE {prefix}/{key}/snapshots/{id}</c>: deletes one with its content.</summary>
internal sealed partial class DeleteEditorSnapshot : IDeleteEndpoint
{
    public static string Path => EditorSnapshotRoutes.Snapshot;
    static string? IEndpointBase.GetPath(IServiceProvider services) => EditorSnapshotRoutes.PathFor(services, Path);
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => EditorSnapshotRoutes.Configure(builder, services, mutation: true);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Id { get; set; } = "";
    [Inject] private readonly EditorSnapshotService snapshots;

    public Task<IResult> HandleAsync(HttpContext httpContext) => snapshots.DeleteAsync(Key, Id, httpContext.RequestAborted);
}

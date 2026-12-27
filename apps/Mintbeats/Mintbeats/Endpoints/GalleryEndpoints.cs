using Mintbeats.Services;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

namespace Mintbeats.Endpoints;

// The gallery under /api/gallery, and a song's named versions under /api/songs/{key}/versions. Publishing is the PublishSong
// action; the list is Spark's query; likes, reports and removal are /spark/moderation.

internal sealed class MintbeatsGalleryGroup : IEndpointGroup
{
    public static string Prefix => "/api/gallery";
}

/// <summary><c>GET /api/gallery/{key}</c>: a published song with its music, for anybody.</summary>
[MemberOf<MintbeatsGalleryGroup>]
internal sealed partial class GetPublicationEndpoint : IGetEndpoint
{
    public static string Path => "/{key}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.RequireRateLimiting(MintbeatsRateLimits.PlayPolicy);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly GalleryService gallery;

    public Task<IResult> HandleAsync(HttpContext httpContext) => gallery.GetAsync(Key, httpContext, httpContext.RequestAborted);
}

/// <summary><c>DELETE /api/gallery/{key}</c>: its author takes the song out of the gallery.</summary>
[MemberOf<MintbeatsGalleryGroup>]
internal sealed partial class WithdrawPublicationEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly GalleryService gallery;

    public Task<IResult> HandleAsync(HttpContext httpContext) => gallery.WithdrawAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>POST /api/gallery/{key}/remix</c>: a song of the caller's own that starts from this one.</summary>
[MemberOf<MintbeatsGalleryGroup>]
internal sealed partial class RemixPublicationEndpoint : IPostEndpoint
{
    public static string Path => "/{key}/remix";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly GalleryService gallery;

    public Task<IResult> HandleAsync(HttpContext httpContext) => gallery.RemixAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>GET /api/gallery/artists/{key}</c>: somebody's page in the gallery.</summary>
[MemberOf<MintbeatsGalleryGroup>]
internal sealed partial class GetGalleryProfileEndpoint : IGetEndpoint
{
    public static string Path => "/artists/{key}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.RequireRateLimiting(MintbeatsRateLimits.PlayPolicy);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly GalleryService gallery;

    public Task<IResult> HandleAsync(HttpContext httpContext) => gallery.GetProfileAsync(Key, httpContext, httpContext.RequestAborted);
}

/// <summary><c>POST /api/gallery/artists/{key}</c>: changes the name and the text of a page.</summary>
[MemberOf<MintbeatsGalleryGroup>]
internal sealed partial class SaveGalleryProfileEndpoint : IPostEndpoint<ProfileRequest>
{
    public static string Path => "/artists/{key}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly GalleryService gallery;

    public override Task<IResult> HandleAsync(ProfileRequest request, CancellationToken cancellationToken) => gallery.SaveProfileAsync(Key, request, cancellationToken);
}

/// <summary><c>GET /api/songs/{key}/versions</c>: the named versions of a song.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class ListSongVersionsEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/versions";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongVersionService versions;

    public Task<IResult> HandleAsync(HttpContext httpContext) => versions.ListAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>POST /api/songs/{key}/versions</c>: keeps the song as it is now under a name.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class KeepSongVersionEndpoint : IPostEndpoint<KeepVersionRequest>
{
    public static string Path => "/{key}/versions";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongVersionService versions;

    public override Task<IResult> HandleAsync(KeepVersionRequest request, CancellationToken cancellationToken) => versions.KeepAsync(Key, request, cancellationToken);
}

/// <summary><c>GET /api/songs/{key}/versions/{version}</c>: the music of one version.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class GetSongVersionEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/versions/{version}";
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Version { get; set; } = "";
    [Inject] private readonly SongVersionService versions;

    public Task<IResult> HandleAsync(HttpContext httpContext) => versions.GetAsync(Key, Version, httpContext.RequestAborted);
}

/// <summary><c>DELETE /api/songs/{key}/versions/{version}</c>.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class DeleteSongVersionEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}/versions/{version}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Version { get; set; } = "";
    [Inject] private readonly SongVersionService versions;

    public Task<IResult> HandleAsync(HttpContext httpContext) => versions.DeleteAsync(Key, Version, httpContext.RequestAborted);
}

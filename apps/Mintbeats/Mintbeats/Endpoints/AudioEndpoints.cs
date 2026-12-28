using Mintbeats.Services;
using Microsoft.AspNetCore.Mvc;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

namespace Mintbeats.Endpoints;

// A song's recordings (docs/mintbeats_PRD.md D55-D59): under /api/songs for its members, /api/play for a link, /api/gallery for a
// published song.

/// <summary><c>POST /api/songs/{key}/audio?name=&amp;rights=&amp;source=</c>: adds the body, an Ogg Opus file, to the song.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class AddSongAudioEndpoint : IPostEndpoint
{
    public static string Path => "/{key}/audio";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => MintbeatsEndpoint.Mutation(builder)
            .RequireRateLimiting(MintbeatsRateLimits.AudioPolicy)
            // A little over the limit, so that a file just past it gets the refusal that names the limit.
            .WithMetadata(new RequestSizeLimitAttribute(MintbeatsLimits.MaxAudioBytes + 1024 * 1024));
    [RouteParam] public string Key { get; set; } = "";
    [QueryParam("name")] public string? Name { get; set; }
    [QueryParam("rights")] public string? Rights { get; set; }
    /// <summary><c>file</c> for a sound file, <c>microphone</c> for what was recorded in the app.</summary>
    [QueryParam("source")] public string? Source { get; set; }
    [Inject] private readonly SongAudioService audio;

    public Task<IResult> HandleAsync(HttpContext httpContext) => audio.AddAsync(Key, Name, Rights, Source, httpContext.Request, httpContext.RequestAborted);
}

/// <summary><c>GET /api/songs/{key}/audio</c>: the song's recordings, and the room that is left.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class ListSongAudioEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/audio";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongAudioService audio;

    public Task<IResult> HandleAsync(HttpContext httpContext) => audio.ListAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>GET /api/songs/{key}/audio/{file}</c>: one recording, for a member.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class GetSongAudioEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/audio/{file}";
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string File { get; set; } = "";
    [Inject] private readonly SongAudioService audio;

    public Task<IResult> HandleAsync(HttpContext httpContext) => audio.GetAsync(Key, File, httpContext, httpContext.RequestAborted);
}

/// <summary><c>DELETE /api/songs/{key}/audio/{file}</c>: removes a recording that the song no longer plays.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class RemoveSongAudioEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}/audio/{file}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string File { get; set; } = "";
    [Inject] private readonly SongAudioService audio;

    public Task<IResult> HandleAsync(HttpContext httpContext) => audio.RemoveAsync(Key, File, httpContext.RequestAborted);
}

/// <summary><c>GET /api/play/{key}/{token}/audio/{file}</c>: one recording, for whoever has the link.</summary>
[MemberOf<MintbeatsPlayGroup>]
internal sealed partial class PlaySongAudioEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/{token}/audio/{file}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.RequireRateLimiting(MintbeatsRateLimits.AudioPolicy);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Token { get; set; } = "";
    [RouteParam] public string File { get; set; } = "";
    [Inject] private readonly SongAudioService audio;

    public Task<IResult> HandleAsync(HttpContext httpContext) => audio.PlayAsync(Key, Token, File, httpContext, httpContext.RequestAborted);
}

/// <summary><c>GET /api/gallery/{key}/audio/{file}</c>: one recording of a published song.</summary>
[MemberOf<MintbeatsGalleryGroup>]
internal sealed partial class GetPublicationAudioEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/audio/{file}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.RequireRateLimiting(MintbeatsRateLimits.AudioPolicy);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string File { get; set; } = "";
    [Inject] private readonly SongAudioService audio;

    public Task<IResult> HandleAsync(HttpContext httpContext) => audio.PublishedAsync(Key, File, httpContext, httpContext.RequestAborted);
}

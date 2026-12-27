using System.Globalization;
using Mintbeats.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

namespace Mintbeats.Endpoints;

// The editor's API under /api/songs and the anonymous play read under /api/play, as generator endpoint classes. Each
// endpoint is a thin shell over a service, which asks SongAccess and owns the rules. Every state-changing call needs the
// antiforgery header.

internal sealed class MintbeatsSongsGroup : IEndpointGroup
{
    public static string Prefix => "/api/songs";
}

internal sealed class MintbeatsPlayGroup : IEndpointGroup
{
    public static string Prefix => "/api/play";
}

/// <summary>The metadata the endpoints share.</summary>
internal static class MintbeatsEndpoint
{
    private static readonly RequireAntiforgeryTokenAttribute Csrf = new(true);

    /// <summary>A state-changing call: the antiforgery header.</summary>
    public static RouteHandlerBuilder Mutation(RouteHandlerBuilder builder) => builder.WithMetadata(Csrf);

    /// <summary>A save: antiforgery, the per-user rate limit, and the size a whole song fits in.</summary>
    public static RouteHandlerBuilder Save(RouteHandlerBuilder builder) =>
        Mutation(builder)
            .RequireRateLimiting(MintbeatsRateLimits.SavePolicy)
            .WithMetadata(new RequestSizeLimitAttribute(MintbeatsLimits.MaxRequestBytes));

    /// <summary>A small state-changing call.</summary>
    public static RouteHandlerBuilder Small(RouteHandlerBuilder builder) =>
        Mutation(builder).WithMetadata(new RequestSizeLimitAttribute(16 * 1024));
}

/// <summary><c>GET /api/songs/{key}/content</c>: the content at one version, with the caller's role.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class GetSongContentEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/content";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongContentService content;

    public Task<IResult> HandleAsync(HttpContext httpContext) => content.GetAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>PATCH /api/songs/{key}/content</c>: a save on a version.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class SaveSongContentEndpoint : IPatchEndpoint<SaveContentRequest>
{
    public static string Path => "/{key}/content";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongContentService content;

    public override Task<IResult> HandleAsync(SaveContentRequest request, CancellationToken cancellationToken)
        => content.SaveAsync(Key, request, cancellationToken);
}

/// <summary><c>GET /api/songs/{key}/content/saves?since={version}</c>: the saves made after a version.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class GetSongSavesEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/content/saves";
    [RouteParam] public string Key { get; set; } = "";
    [QueryParam("since")] public string? Since { get; set; }
    [Inject] private readonly SongContentService content;

    public Task<IResult> HandleAsync(HttpContext httpContext)
        => long.TryParse(Since, NumberStyles.None, CultureInfo.InvariantCulture, out var since)
            ? content.SavesAsync(Key, since, httpContext.RequestAborted)
            : Task.FromResult(SongRefusal.Invalid("invalid", "since").ToResult());
}

/// <summary><c>POST /api/songs/{key}/lease</c>: takes or renews the parts a tab edits (D7, D36).</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class TakeSongLeaseEndpoint : IPostEndpoint<LeaseRequest>
{
    public static string Path => "/{key}/lease";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongLeaseService leases;

    public override Task<IResult> HandleAsync(LeaseRequest request, CancellationToken cancellationToken) => leases.TakeAsync(Key, request, cancellationToken);
}

/// <summary><c>POST /api/songs/{key}/lease/request</c>: takes parts, or asks whoever holds them (D38).</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class RequestSongLeaseEndpoint : IPostEndpoint<LeaseRequest>
{
    public static string Path => "/{key}/lease/request";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongLeaseService leases;

    public override Task<IResult> HandleAsync(LeaseRequest request, CancellationToken cancellationToken) => leases.AskAsync(Key, request, cancellationToken);
}

/// <summary><c>POST /api/songs/{key}/lease/release</c>: lets a tab's parts go.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class ReleaseSongLeaseEndpoint : IPostEndpoint<LeaseRequest>
{
    public static string Path => "/{key}/lease/release";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongLeaseService leases;

    public override Task<IResult> HandleAsync(LeaseRequest request, CancellationToken cancellationToken) => leases.ReleaseAsync(Key, request, cancellationToken);
}

/// <summary><c>POST /api/songs/{key}/copy</c>: a copy of the song, the caller's own.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class CopySongEndpoint : IPostEndpoint<CopySongRequest>
{
    public static string Path => "/{key}/copy";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Save(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongContentService content;

    public override async Task<IResult> HandleAsync(CopySongRequest request, CancellationToken cancellationToken)
    {
        var copy = await content.CopyAsync(Key, request.Title, cancellationToken);
        return copy.Error ?? copy.Refusal?.ToResult() ?? TypedResults.Json(new { id = copy.Id, key = SongKeys.KeyOf(copy.Id!) });
    }
}

/// <summary><c>GET /api/songs/{key}/share-link</c>: whether the song has a link to play it (its owner).</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class GetShareLinkEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/share-link";
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongShareService shares;

    public Task<IResult> HandleAsync(HttpContext httpContext) => shares.GetAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>POST /api/songs/{key}/share-link</c>: a new link, ending the old one.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class CreateShareLinkEndpoint : IPostEndpoint
{
    public static string Path => "/{key}/share-link";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongShareService shares;

    public Task<IResult> HandleAsync(HttpContext httpContext) => shares.CreateAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>DELETE /api/songs/{key}/share-link</c>: the link stops working at once.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class RevokeShareLinkEndpoint : IDeleteEndpoint
{
    public static string Path => "/{key}/share-link";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongShareService shares;

    public Task<IResult> HandleAsync(HttpContext httpContext) => shares.RevokeAsync(Key, httpContext.RequestAborted);
}

/// <summary><c>POST /api/songs/{key}/invitations</c>: mails an invitation (the owner).</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class InviteSongMemberEndpoint : IPostEndpoint<InviteSongMemberRequest>
{
    public static string Path => "/{key}/invitations";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [RouteParam] public string Key { get; set; } = "";
    [Inject] private readonly SongInvitationService invitations;

    public override async Task<IResult> HandleAsync(InviteSongMemberRequest request, CancellationToken cancellationToken)
    {
        var (refusal, error) = await invitations.InviteAsync(Key, request.Email, request.Role, cancellationToken);
        return error ?? refusal?.ToResult() ?? TypedResults.NoContent();
    }
}

/// <summary><c>POST /api/songs/invitations/accept</c>: joins the caller with the two values of a mailed link.</summary>
[MemberOf<MintbeatsSongsGroup>]
internal sealed partial class AcceptSongInvitationEndpoint : IPostEndpoint<AcceptSongInvitationRequest>
{
    public static string Path => "/invitations/accept";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => MintbeatsEndpoint.Small(builder);
    [Inject] private readonly SongInvitationService invitations;
    [Inject] private readonly SongAccess access;

    public override async Task<IResult> HandleAsync(AcceptSongInvitationRequest request, CancellationToken cancellationToken)
    {
        if (access.UserId is null)
            return TypedResults.Unauthorized();
        return await invitations.AcceptAsync(request.Id, request.Token, cancellationToken) is { } joined
            ? TypedResults.Json(new { songId = joined.SongId, key = joined.Key, role = joined.Role.ToString() })
            : TypedResults.NotFound();
    }
}

/// <summary><c>GET /api/play/{key}/{token}</c>: the song behind a link, for anybody.</summary>
[MemberOf<MintbeatsPlayGroup>]
internal sealed partial class PlaySongEndpoint : IGetEndpoint
{
    public static string Path => "/{key}/{token}";
    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.RequireRateLimiting(MintbeatsRateLimits.PlayPolicy);
    [RouteParam] public string Key { get; set; } = "";
    [RouteParam] public string Token { get; set; } = "";
    [Inject] private readonly SongShareService shares;

    public Task<IResult> HandleAsync(HttpContext httpContext) => shares.PlayAsync(Key, Token, httpContext.RequestAborted);
}

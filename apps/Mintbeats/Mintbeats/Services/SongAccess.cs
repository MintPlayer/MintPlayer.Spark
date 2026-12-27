using System.Security.Claims;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mintbeats.Services;

/// <summary>A song the caller reaches, with their role in it; or why not.</summary>
public sealed record SongReach(Song? Song, ESongRole Role, IResult? Error);

/// <summary>
/// The one place that decides what a user may do with a song (D10): the row rules (<c>MintbeatsAccessRules</c>) and every
/// endpoint ask here.
/// </summary>
/// <remarks>
/// A song that is not yours answers like one that does not exist (404), so ids of other people's songs do not leak. A member
/// who may only view it is told so (403): they know it exists.
/// </remarks>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongAccess
{
    private const int PageSize = 1024;

    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;

    public string? UserId => currentUser.IsAuthenticated ? currentUser.Id : null;

    /// <summary>The signed-in user's name, or null.</summary>
    public string? UserName => currentUser.IsAuthenticated ? httpContextAccessor.HttpContext?.User.FindFirstValue(ClaimTypes.Name) : null;

    /// <summary>
    /// The songs <paramref name="userId"/> is a member of, with their role, read by id prefix straight from storage (no
    /// index): a membership counts, and stops counting, on the very next request.
    /// </summary>
    public async Task<IReadOnlyDictionary<string, ESongRole>> MembershipsAsync(string userId, CancellationToken ct)
    {
        var roles = new Dictionary<string, ESongRole>(StringComparer.OrdinalIgnoreCase);
        var prefix = SongMember.PrefixOf(userId);
        for (var start = 0; ; start += PageSize)
        {
            var page = await session.LoadStartingWithAsync<SongMember>(prefix, start, PageSize, cancellationToken: ct);
            foreach (var member in page)
                roles[member.SongId] = member.Role;
            if (page.Count < PageSize)
                return roles;
        }
    }

    /// <summary>The role of <paramref name="userId"/> in <paramref name="song"/>, or null for a stranger.</summary>
    public async Task<ESongRole?> RoleAsync(Song song, string userId, CancellationToken ct)
    {
        if (song.CreatedBy == userId)
            return ESongRole.Owner;
        var member = await session.LoadAsync<SongMember>(SongMember.IdOf(userId, song.Id!), ct);
        // A member document never makes an owner.
        return member is null ? null : member.Role >= ESongRole.Editor ? ESongRole.Editor : ESongRole.Viewer;
    }

    /// <summary>The song of <paramref name="key"/> for a caller with at least <paramref name="required"/>: 401, 404 or 403 otherwise.</summary>
    public async Task<SongReach> ReachAsync(string key, ESongRole required, CancellationToken ct)
    {
        if (UserId is not { } userId)
            return new(null, default, TypedResults.Unauthorized());
        if (!SongKeys.IsKey(key))
            return new(null, default, TypedResults.NotFound());

        var song = await session.LoadAsync<Song>(SongKeys.IdOf(key), ct);
        if (song is null || await RoleAsync(song, userId, ct) is not { } role)
            return new(null, default, TypedResults.NotFound());

        return role < required
            ? new(null, role, TypedResults.StatusCode(StatusCodes.Status403Forbidden))
            : new(song, role, null);
    }
}

using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;

namespace Mintbeats.Entities;

/// <summary>
/// Somebody else's place in a song (docs/mintbeats_PRD.md D10): a viewer or an editor. One document per user and song, with
/// the fixed id <see cref="IdOf"/>, so a user's memberships are read by id prefix, straight from storage: a member who was
/// just removed is refused on the very next request (D39). Made only by accepting an invitation.
/// </summary>
public partial class SongMember
{
    public string? Id { get; set; }

    public string SongId { get; set; } = string.Empty;

    /// <summary>The song's owner, so the owner reaches the row without a look at the song.</summary>
    public string OwnerId { get; set; } = string.Empty;

    public string UserId { get; set; } = string.Empty;

    /// <summary>The member's user name when they joined. Never the address.</summary>
    public string? UserName { get; set; }

    [LookupReference(typeof(SongRole))]
    public ESongRole Role { get; set; } = ESongRole.Viewer;

    public DateTime? AddedAtUtc { get; set; }

    /// <summary>The id prefix of every membership of <paramref name="userId"/>.</summary>
    public static string PrefixOf(string userId) => $"songmembers/{userId.ToLowerInvariant()}/";

    public static string IdOf(string userId, string songId) => PrefixOf(userId) + songId.ToLowerInvariant();
}

using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;

namespace Mintbeats.Entities;

/// <summary>
/// A pending invitation to a song, mailed to an address. The link carries a single-use token, of which only the SHA-256 is
/// stored here. Accepting deletes the document; it expires after 14 days.
/// </summary>
public partial class SongInvitation : IExpiring
{
    public string? Id { get; set; }

    public string SongId { get; set; } = string.Empty;

    public string OwnerId { get; set; } = string.Empty;

    public string Email { get; set; } = string.Empty;

    [LookupReference(typeof(SongRole))]
    public ESongRole Role { get; set; } = ESongRole.Viewer;

    public DateTime? InvitedAtUtc { get; set; }

    public DateTime? ExpiresAtUtc { get; set; }

    [IgnoreProperty]
    public string? TokenHash { get; set; }
}

using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Moderation;
using MintPlayer.Spark.Moderation.Documents;

namespace Mintbeats.Entities;

/// <summary>
/// A song in the gallery (docs/mintbeats_PRD.md D32), <c>publications/{songKey}</c>: one per song, so that a song that was
/// removed cannot simply be published again. It holds a fixed copy of the song's content; what the author changes later is
/// not here until they publish again.
/// </summary>
/// <remarks>
/// Written by <c>GalleryService</c> only: nobody holds New or Edit on it. <see cref="AuthorId"/>, <see cref="PostedAt"/> and
/// <see cref="RemovedAt"/> are Moderation's.
/// </remarks>
public partial class Publication : IModerationRemovable
{
    public string? Id { get; set; }

    public string Title { get; set; } = string.Empty;

    public string? Composer { get; set; }

    public string? Arranger { get; set; }

    public string? Description { get; set; }

    [LookupReference(typeof(SongGenre))]
    public ESongGenre Genre { get; set; }

    [LookupReference(typeof(PublishLicence))]
    public EPublishLicence Licence { get; set; }

    /// <summary>Whether others may make their own version of it in Mintbeats (D34).</summary>
    public bool AllowRemix { get; set; }

    [LookupReference(typeof(MusicOrigin))]
    public EMusicOrigin Origin { get; set; }

    public string? OriginSource { get; set; }

    /// <summary>Never fetched by the server (D28).</summary>
    public string? OriginUrl { get; set; }

    public int Bars { get; set; }

    public int TrackCount { get; set; }

    /// <summary>The song it is a remix of, by name: it stays when that song is withdrawn (D34).</summary>
    public string? RemixOfTitle { get; set; }

    public string? RemixOfAuthor { get; set; }

    /// <summary>When the copy that is in the gallery now was made.</summary>
    public DateTimeOffset? PublishedAt { get; set; }

    public string? AuthorId { get; set; }

    public DateTimeOffset? PostedAt { get; set; }

    public DateTimeOffset? RemovedAt { get; set; }

    [IgnoreProperty]
    public string? RemixOfId { get; set; }

    [IgnoreProperty]
    public string SongId { get; set; } = string.Empty;

    /// <summary>The author's page. An id, so that a new name shows everywhere.</summary>
    [IgnoreProperty]
    public Id<GalleryProfile>? Profile { get; set; }

    /// <summary>The likes, which Moderation counts in a document of its own.</summary>
    [IgnoreProperty]
    public Id<ModerationTally>? Tally { get; set; }

    [IgnoreProperty]
    public string ContentKey { get; set; } = string.Empty;

    [IgnoreProperty]
    public long Bytes { get; set; }

    /// <summary>When the author stated that they may publish it, each time they publish.</summary>
    [IgnoreProperty]
    public DateTimeOffset? DeclaredAt { get; set; }

    public const string Prefix = "publications/";

    public static string IdOf(string songKey) => Prefix + songKey.ToLowerInvariant();

    public static string KeyOf(string id) => id.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase) ? id[Prefix.Length..].ToLowerInvariant() : id.ToLowerInvariant();
}

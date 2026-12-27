using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Sharing;
using MintPlayer.Spark.History;

namespace Mintbeats.Entities;

/// <summary>
/// A song: what the lists and its page show. Its content (tracks, notes, tempo) is not in the model
/// (docs/mintbeats_PRD.md §4.7): it is <see cref="SongContent"/> and <see cref="SongTrackContent"/>, which only the editor's
/// endpoints read and write.
/// </summary>
/// <remarks>
/// It is in the app, not in Mintbeats.Library: <see cref="ISparkShareable"/> and <c>IExpiring</c> need the framework.
/// The owner is <see cref="IAuditCreated.CreatedBy"/>, which History stamps. The other members are <see cref="SongMember"/>
/// documents. A song is visible to its owner and members only.
/// </remarks>
public partial class Song : IAuditable, ISparkShareable
{
    public string? Id { get; set; }

    public string Title { get; set; } = string.Empty;

    /// <summary>Who wrote the melody.</summary>
    public string? Composer { get; set; }

    /// <summary>Who made this arrangement of it.</summary>
    public string? Arranger { get; set; }

    public string? Description { get; set; }

    /// <summary>The owner's name, so a list of shared songs says whose they are.</summary>
    public string? OwnerName { get; set; }

    /// <summary>The number of bars, taken from the content's shared properties at each save.</summary>
    public int Bars { get; set; }

    /// <summary>The number of tracks.</summary>
    public int TrackCount { get; set; }

    /// <summary>What the content takes, in UTF-8 bytes. It counts against the owner's storage quota.</summary>
    public long ContentBytes { get; set; }

    // D27: where an import came from. Recorded from stage 1, although only the gallery will need it.

    /// <summary>Where the music came from, e.g. a site's or a collection's name.</summary>
    public string? OriginSource { get; set; }

    /// <summary>The address it came from. Never fetched by the server (D28).</summary>
    public string? OriginUrl { get; set; }

    /// <summary>The licence it came under.</summary>
    public string? OriginLicence { get; set; }

    /// <summary>The date of the original, or of the import, as the user gives it.</summary>
    public DateOnly? OriginDate { get; set; }

    /// <summary>The user's own statement about the right to use it.</summary>
    public string? OriginDeclaration { get; set; }

    // D34: a remix names the song it came from, also when that one is withdrawn. Set when it is made, never by a form.

    public string? RemixOfTitle { get; set; }

    public string? RemixOfAuthor { get; set; }

    /// <summary>The publication it was made from.</summary>
    [IgnoreProperty]
    public string? RemixOfId { get; set; }

    /// <summary>That song's licence then, which binds what this one may be published with.</summary>
    [IgnoreProperty]
    public EPublishLicence? RemixOfLicence { get; set; }

    /// <summary>When it was last published in the gallery; empty when it is not in it.</summary>
    public DateTimeOffset? PublishedAt { get; set; }

    public string? CreatedBy { get; set; }
    public DateTimeOffset? CreatedAt { get; set; }
    public string? ModifiedBy { get; set; }
    public DateTimeOffset? ModifiedAt { get; set; }

    /// <summary>The link to play (D31); the framework's, never a model attribute.</summary>
    [IgnoreProperty]
    public string? ShareTokenHash { get; set; }
}

using MintPlayer.Spark.Abstractions;

namespace Mintbeats.Entities;

/// <summary>
/// A named version of a song (docs/mintbeats_PRD.md D45), <c>songversions/{songKey}/{contentKey}</c>: a fixed copy of its
/// content as it was. The copy is ordinary <see cref="SongContent"/> under a key of its own, which no song has, so the
/// editor's endpoints never reach it.
/// </summary>
public class SongVersion
{
    public string? Id { get; set; }

    public string SongId { get; set; } = string.Empty;

    /// <summary>The song's owner, whose storage it takes.</summary>
    public string OwnerId { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary>Who kept it.</summary>
    public string? ByName { get; set; }

    public DateTime AtUtc { get; set; }

    public int Bars { get; set; }

    public int TrackCount { get; set; }

    public long Bytes { get; set; }

    /// <summary>Where the copy is: <c>songcontents/{ContentKey}</c>.</summary>
    public string ContentKey { get; set; } = string.Empty;

    public static string PrefixOf(string songKey) => $"songversions/{songKey}/";

    public static string IdOf(string songKey, string contentKey) => PrefixOf(songKey) + contentKey;
}

/// <summary>
/// Somebody's page in the gallery, <c>galleryprofiles/{key}</c>: the name they publish under, which they choose themselves
/// and which is not their user name (D46).
/// </summary>
[IdKind(SparkIdKind.Natural)]
public sealed partial class GalleryProfile
{
    public Id<GalleryProfile> Id { get; set; }

    public string UserId { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? About { get; set; }

    /// <summary>One per account. The account's id is a random key, and says nothing about the person.</summary>
    public static string IdOf(string userId) => "galleryprofiles/" + userId[(userId.IndexOf('/') + 1)..].ToLowerInvariant();
}

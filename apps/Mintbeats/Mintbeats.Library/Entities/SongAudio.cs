namespace Mintbeats.Entities;

/// <summary>What somebody declares when they add a recording (docs/mintbeats_PRD.md D59).</summary>
public enum EAudioRights
{
    /// <summary>They recorded it themselves.</summary>
    Own = 1,
    /// <summary>Whoever made it gave permission.</summary>
    Permission = 2,
    /// <summary>It has a licence that allows it.</summary>
    FreeLicence = 3,
}

/// <summary>
/// That a song, or a published copy of one, has a recording (docs/mintbeats_PRD.md D57): <c>songaudios/{contentKey}/{hash}</c>.
/// The file itself is on disk once, under its SHA-256. Only this document opens it, so knowing a hash gives nothing.
/// </summary>
public class SongAudio
{
    public string? Id { get; set; }

    /// <summary>The song it belongs to, also for a published copy.</summary>
    public string SongId { get; set; } = string.Empty;

    /// <summary>The song's key, or that of the published copy.</summary>
    public string ContentKey { get; set; } = string.Empty;

    /// <summary>The file's SHA-256, in lower-case hexadecimal.</summary>
    public string Hash { get; set; } = string.Empty;

    /// <summary>The song's owner, whose storage it takes.</summary>
    public string OwnerId { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public long Bytes { get; set; }

    public double Seconds { get; set; }

    public int Channels { get; set; }

    public EAudioRights Rights { get; set; }

    /// <summary>It was a sound file. False for what the microphone recorded: notes are made from files only (D75).</summary>
    public bool IsFromFile { get; set; }

    /// <summary>Who added it, and with that declared the rights.</summary>
    public string DeclaredBy { get; set; } = string.Empty;

    public DateTime DeclaredAtUtc { get; set; }

    public static string PrefixOf(string contentKey) => $"songaudios/{contentKey}/";

    public static string IdOf(string contentKey, string hash) => PrefixOf(contentKey) + hash;
}

/// <summary>
/// A file that was in a song a moderator removed (D59), <c>blockedaudios/{hash}/{publicationKey}</c>. While there is one, the
/// file is not taken again. It goes when an appeal is granted.
/// </summary>
public class BlockedAudio
{
    public string? Id { get; set; }

    /// <summary>The key of the song that was removed.</summary>
    public string PublicationKey { get; set; } = string.Empty;

    public DateTime AtUtc { get; set; }

    public static string PrefixOf(string hash) => $"blockedaudios/{hash}/";

    public static string IdOf(string hash, string publicationKey) => PrefixOf(hash) + publicationKey;
}

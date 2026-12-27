namespace Mintbeats.Entities;

// A song's content (docs/mintbeats_PRD.md §4.7). None of it is in the Spark model: only the editor's endpoints read and write
// it. The server keeps the music as JSON text it does not interpret: it checks ids, sizes and JSON kinds, no more.

/// <summary>
/// The head of a song's content, <c>songcontents/{key}</c>: its one version, the properties the tracks share, and which
/// tracks there are. A song has none until its first save: it then reads as version 0.
/// </summary>
public class SongContent
{
    public string? Id { get; set; }

    public string SongId { get; set; } = string.Empty;

    /// <summary>Raised by every save. A save names the version it started from (409 otherwise).</summary>
    public long Version { get; set; }

    /// <summary>
    /// The newest form of a song that a page which saved it knows. A page that knows less would drop what it does not know, such as the
    /// words, so its saves are refused (D74). 0 for a song from before there was such a number.
    /// </summary>
    public int Format { get; set; }

    /// <summary>The shared properties (bars, tempos, meters, keys, repeats) as the client sent them: a JSON object, or empty.</summary>
    public string Head { get; set; } = string.Empty;

    public List<string> TrackIds { get; set; } = [];

    /// <summary>The head and the tracks together, in UTF-8 bytes.</summary>
    public long Bytes { get; set; }

    public static string IdOf(string songKey) => $"songcontents/{songKey}";
}

/// <summary>One track's content, <c>songtrackcontents/{key}/{trackId}</c>: a save touches only the tracks it changes.</summary>
public class SongTrackContent
{
    public string? Id { get; set; }

    public string SongId { get; set; } = string.Empty;

    public string TrackId { get; set; } = string.Empty;

    /// <summary>The track's own properties (name, instrument, volume, …), a JSON object.</summary>
    public string Props { get; set; } = "{}";

    /// <summary>A JSON object from a record's key (<c>event/{clip}/{id}</c>, <c>clip/{id}</c>, …) to the record.</summary>
    public string Records { get; set; } = "{}";

    public int RecordCount { get; set; }

    public long Bytes { get; set; }

    public static string PrefixOf(string songKey) => $"songtrackcontents/{songKey}/";

    public static string IdOf(string songKey, string trackId) => PrefixOf(songKey) + trackId;
}

/// <summary>
/// A save that was made, <c>songsaves/{key}/{version}</c>, so that other tabs can fetch what they missed. Only the latest
/// ones are kept.
/// </summary>
public class SongSave
{
    public string? Id { get; set; }

    public string SongId { get; set; } = string.Empty;

    public long Version { get; set; }

    public string UserId { get; set; } = string.Empty;

    public string? UserName { get; set; }

    /// <summary>The name of the tab that made it.</summary>
    public string Origin { get; set; } = string.Empty;

    public string? SaveId { get; set; }

    /// <summary>The save's changes as JSON; empty when they were too large to keep, so a tab that needs them loads again.</summary>
    public string Changes { get; set; } = string.Empty;

    public DateTime AtUtc { get; set; }

    public static string PrefixOf(string songKey) => $"songsaves/{songKey}/";

    public static string IdOf(string songKey, long version) => PrefixOf(songKey) + version.ToString("D19", System.Globalization.CultureInfo.InvariantCulture);
}

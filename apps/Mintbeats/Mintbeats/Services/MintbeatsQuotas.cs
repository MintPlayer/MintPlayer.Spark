namespace Mintbeats.Services;

/// <summary>The limits per user and per song (<c>Mintbeats:Quotas</c>).</summary>
public sealed class MintbeatsQuotas
{
    /// <summary>Songs one account may own.</summary>
    public int MaxSongs { get; set; } = 200;

    /// <summary>The content of all songs an account owns, with their named versions and what is published, in bytes.</summary>
    public long MaxStorageBytes { get; set; } = 100L * 1024 * 1024;

    /// <summary>The recordings in all songs an account owns, each file once, in bytes (D55).</summary>
    public long MaxAudioBytes { get; set; } = 200L * 1024 * 1024;

    /// <summary>The recordings of everybody together, so that they never fill the server's disk (D55).</summary>
    public long MaxAudioTotalBytes { get; set; } = 5L * 1024 * 1024 * 1024;

    /// <summary>One song's content. Kept below <see cref="MintbeatsLimits.MaxRequestBytes"/>, so a save that rewrites the whole song fits.</summary>
    public long MaxSongBytes { get; set; } = 4L * 1024 * 1024;

    public int MaxTracks { get; set; } = 32;

    public int MaxRecordsPerTrack { get; set; } = 20_000;

    public int MaxBars { get; set; } = 2_000;

    /// <summary>Members and pending invitations of one song.</summary>
    public int MaxMembers { get; set; } = 50;

    /// <summary>Named versions of one song.</summary>
    public int MaxVersions { get; set; } = 50;
}

/// <summary>Bounds of one request, and of what is kept of a save. Not configurable: the client is written against them.</summary>
public static class MintbeatsLimits
{
    /// <summary>
    /// The newest form of a song that a page can know (D74): <c>SONG_FORMAT</c> in <c>@mintplayer/music-formats</c>, and the two change together.
    /// More is refused, or one save could keep every page out of a song.
    /// </summary>
    public const int SongFormat = 4;

    public const long MaxRequestBytes = 8L * 1024 * 1024;

    /// <summary>One recording. Ten minutes at 128 kbit/s are 9.2 MB.</summary>
    public const long MaxAudioBytes = 12L * 1024 * 1024;

    public const int MaxAudioSeconds = 10 * 60;

    public const int MaxHeadBytes = 64 * 1024;

    public const int MaxTrackPropsBytes = 48 * 1024;

    public const int MaxRecordBytes = 8 * 1024;

    /// <summary>Track and record changes in one save: enough to move every note of a song, as inserting a bar at the start does.</summary>
    public const int MaxChanges = 40_000;

    /// <summary>A save with more JSON than this is not kept for the other tabs: they load the content again.</summary>
    public const int MaxKeptSaveBytes = 512 * 1024;

    /// <summary>How many of the latest saves of a song are kept.</summary>
    public const int KeptSaves = 100;
}

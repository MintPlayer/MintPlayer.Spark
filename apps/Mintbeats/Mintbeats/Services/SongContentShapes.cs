using System.Text.Json;

namespace Mintbeats.Services;

// The shapes of the editor's API. The music itself is JSON the server does not interpret.

/// <summary>
/// A save (PATCH): what one editing step, or a few, left behind. A property that is absent is not touched.
/// </summary>
public sealed class SaveContentRequest
{
    /// <summary>The version the client's changes are made on.</summary>
    public long BaseVersion { get; set; }

    /// <summary>The form of a song that the page knows. A page from before there was one sends none.</summary>
    public int Format { get; set; }

    /// <summary>The browser tab's own name, with the user what a lease belongs to (D36).</summary>
    public string? Origin { get; set; }

    /// <summary>The client's own id of this save, so it recognises it when the answer got lost.</summary>
    public string? SaveId { get; set; }

    /// <summary>The shared properties, all of them: a JSON object.</summary>
    public JsonElement Head { get; set; }

    /// <summary>
    /// Set when bars came in or went. The records that moved are among <see cref="Records"/>, already shifted by the client;
    /// this is kept for the other tabs, which rebase their undo steps on it (D6). Such a save takes every track.
    /// </summary>
    public BarsChange? Bars { get; set; }

    /// <summary>Tracks added, changed (their properties) or removed.</summary>
    public List<TrackChange>? Tracks { get; set; }

    public List<RecordChange>? Records { get; set; }
}

/// <summary><c>BarsOp</c> of <c>@mintplayer/music-model</c>: empty bars before <see cref="Bar"/>, or bars that go when the count is negative.</summary>
public sealed class BarsChange
{
    public int Bar { get; set; }
    public int Count { get; set; }
    /// <summary>A fraction, <c>[numerator, denominator]</c>.</summary>
    public int[]? At { get; set; }
    /// <summary>A fraction, <c>[numerator, denominator]</c>.</summary>
    public int[]? Length { get; set; }
}

public sealed class TrackChange
{
    public string? Id { get; set; }
    /// <summary>The track's properties (a JSON object), or JSON null to remove the track with its records.</summary>
    public JsonElement Value { get; set; }
}

public sealed class RecordChange
{
    /// <summary><c>clip</c>, <c>placement</c>, <c>event</c>, <c>tuplet</c> or <c>slur</c>.</summary>
    public string? Kind { get; set; }
    public string? Track { get; set; }
    /// <summary>The clip an event, tuplet or slur is in. Not used for a clip or a placement.</summary>
    public string? Clip { get; set; }
    public string? Id { get; set; }
    /// <summary>The record (a JSON object), or JSON null to remove it.</summary>
    public JsonElement Value { get; set; }
}

/// <summary>POST a copy.</summary>
public sealed class CopySongRequest
{
    public string? Title { get; set; }
}

/// <summary>POST an invitation.</summary>
public sealed class InviteSongMemberRequest
{
    public string? Email { get; set; }
    /// <summary><c>Viewer</c> or <c>Editor</c>.</summary>
    public string? Role { get; set; }
}

/// <summary>POST an invitation's acceptance, with the two values of the mailed link.</summary>
public sealed class AcceptSongInvitationRequest
{
    public string? Id { get; set; }
    public string? Token { get; set; }
}

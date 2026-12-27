using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Mintbeats.Services;

/// <summary>
/// The server never trusts a save's shape: ids, sizes, JSON kinds and counts are checked here, and nothing else of the music
/// is read.
/// </summary>
public static partial class SongContentValidator
{
    public const string SongPart = "song";

    private static readonly string[] Kinds = ["clip", "placement", "event", "tuplet", "slur"];

    /// <summary>The kinds whose records are in a clip.</summary>
    public static bool IsInClip(string kind) => kind is "event" or "tuplet" or "slur";

    /// <summary>The key a record is stored under in its track.</summary>
    public static string KeyOf(RecordChange record)
        => IsInClip(record.Kind!) ? $"{record.Kind}/{record.Clip}/{record.Id}" : $"{record.Kind}/{record.Id}";

    public static int Size(JsonElement element) => Encoding.UTF8.GetByteCount(element.GetRawText());

    public static SongRefusal? Check(SaveContentRequest request, MintbeatsQuotas quotas)
    {
        if (request.BaseVersion < 0)
            return SongRefusal.Invalid("invalid", "baseVersion");
        if (request.Format is < 0 or > MintbeatsLimits.SongFormat)
            return SongRefusal.Invalid("invalid", "format");
        if (request.Origin is not { } origin || !SongEditing.TabName().IsMatch(origin))
            return SongRefusal.Invalid("invalid", "origin");
        if (request.SaveId is { } saveId && !IdPattern().IsMatch(saveId))
            return SongRefusal.Invalid("invalid", "saveId");

        if (CheckHead(request.Head, quotas) is { } head)
            return head;
        if (request.Bars is { } bars && CheckBars(bars, quotas) is { } refusal)
            return refusal;

        var changes = (request.Tracks?.Count ?? 0) + (request.Records?.Count ?? 0);
        if (changes == 0 && request.Head.ValueKind == JsonValueKind.Undefined && request.Bars is null)
            return SongRefusal.Invalid("emptySave");
        if (changes > MintbeatsLimits.MaxChanges)
            return SongRefusal.Quota("tooManyChanges", MintbeatsLimits.MaxChanges);

        var tracks = new HashSet<string>(StringComparer.Ordinal);
        foreach (var track in request.Tracks ?? [])
        {
            if (track?.Id is not { } id || !TrackIdPattern().IsMatch(id) || id == SongPart || !tracks.Add(id))
                return SongRefusal.Invalid("invalid", "tracks.id");
            if (track.Value.ValueKind is not (JsonValueKind.Object or JsonValueKind.Null))
                return SongRefusal.Invalid("invalid", "tracks.value");
            if (track.Value.ValueKind == JsonValueKind.Object && Size(track.Value) > MintbeatsLimits.MaxTrackPropsBytes)
                return SongRefusal.Quota("trackTooLarge", MintbeatsLimits.MaxTrackPropsBytes);
        }

        var records = new HashSet<(string, string)>();
        foreach (var record in request.Records ?? [])
        {
            if (record?.Kind is not { } kind || !Kinds.Contains(kind, StringComparer.Ordinal))
                return SongRefusal.Invalid("invalid", "records.kind");
            if (record.Track is not { } track || !TrackIdPattern().IsMatch(track))
                return SongRefusal.Invalid("invalid", "records.track");
            if (record.Id is not { } id || !IdPattern().IsMatch(id))
                return SongRefusal.Invalid("invalid", "records.id");
            if (IsInClip(kind) && (record.Clip is not { } clip || !IdPattern().IsMatch(clip)))
                return SongRefusal.Invalid("invalid", "records.clip");
            if (record.Value.ValueKind is not (JsonValueKind.Object or JsonValueKind.Null))
                return SongRefusal.Invalid("invalid", "records.value");
            if (record.Value.ValueKind == JsonValueKind.Object && Size(record.Value) > MintbeatsLimits.MaxRecordBytes)
                return SongRefusal.Quota("recordTooLarge", MintbeatsLimits.MaxRecordBytes);
            if (!records.Add((track, KeyOf(record))))
                return SongRefusal.Invalid("invalid", "records.duplicate");
        }

        return null;
    }

    private static SongRefusal? CheckHead(JsonElement head, MintbeatsQuotas quotas)
    {
        if (head.ValueKind == JsonValueKind.Undefined)
            return null;
        if (head.ValueKind != JsonValueKind.Object)
            return SongRefusal.Invalid("invalid", "head");
        if (Size(head) > MintbeatsLimits.MaxHeadBytes)
            return SongRefusal.Quota("headTooLarge", MintbeatsLimits.MaxHeadBytes);
        // The one property the server reads: the bar count the song list shows.
        if (head.TryGetProperty("bars", out var bars) && (bars.ValueKind != JsonValueKind.Number || !bars.TryGetInt32(out var count) || count < 0))
            return SongRefusal.Invalid("invalid", "head.bars");
        if (head.TryGetProperty("bars", out var total) && total.GetInt32() > quotas.MaxBars)
            return SongRefusal.Quota("tooManyBars", quotas.MaxBars);
        return null;
    }

    private static SongRefusal? CheckBars(BarsChange bars, MintbeatsQuotas quotas)
    {
        if (bars.Bar < 0 || bars.Bar > quotas.MaxBars || bars.Count == 0 || Math.Abs((long)bars.Count) > quotas.MaxBars)
            return SongRefusal.Invalid("invalid", "bars");
        if (bars.At is not [>= 0, > 0] || bars.Length is not [>= 0, > 0])
            return SongRefusal.Invalid("invalid", "bars");
        return null;
    }

    /// <summary>An id the client chose: a record's, a clip's, a tab's, a save's.</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{1,64}$")]
    private static partial Regex IdPattern();

    /// <summary>A track id is part of a document id, so it is lower case.</summary>
    [GeneratedRegex("^[a-z0-9_-]{1,64}$")]
    private static partial Regex TrackIdPattern();
}

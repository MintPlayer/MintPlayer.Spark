using System.Buffers;
using System.Text;
using System.Text.Json;
using Cadenza.Entities;
using Cadenza.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.EditorHosting;

namespace Cadenza.Services;

/// <summary>
/// The content of a song (docs/cadenza_PRD.md §4.7): load it, save changes to it on the version they are based on, fetch the
/// saves since a version, and copy a song. Every method asks <see cref="SongAccess"/> first.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongContentService
{
    /// <summary>One answer to "what did I miss" stops after this much; the client asks again from the last version it got.</summary>
    private const int MaxSavesAnswerBytes = 4 * 1024 * 1024;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly SongOwnerQuotas quotas;
    [Inject] private readonly SongEditing editing;
    [Inject] private readonly TimeProvider time;

    // ---------------------------------------------------------------- load

    public async Task<IResult> GetAsync(string key, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        if (reach.Error is { } error)
            return error;

        var snapshot = await contents.ReadAsync(key.ToLowerInvariant(), ct);
        return Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteNumber("version", snapshot.Version);
            writer.WriteString("title", reach.Song!.Title);
            writer.WriteString("role", reach.Role.ToString());
            snapshot.Write(writer);
            writer.WriteEndObject();
        });
    }

    // ---------------------------------------------------------------- save

    public async Task<IResult> SaveAsync(string key, SaveContentRequest request, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return error;
        var song = reach.Song!;
        if (SongContentValidator.Check(request, quotas.Limits) is { } invalid)
            return invalid.ToResult();

        key = key.ToLowerInvariant();
        session.OptimisticConcurrency = true;
        var content = await session.LoadAsync<SongContent>(SongContent.IdOf(key), ct);
        var version = content?.Version ?? 0;
        if (request.BaseVersion != version)
            return SongRefusal.Conflict(version).ToResult();

        var isNew = content is null;
        content ??= new SongContent { Id = SongContent.IdOf(key), SongId = song.Id! };

        var trackChanges = request.Tracks ?? [];
        var recordChanges = request.Records ?? [];
        var existing = content.TrackIds.ToHashSet(StringComparer.Ordinal);
        var removed = trackChanges.Where(t => t.Value.ValueKind == JsonValueKind.Null).Select(t => t.Id!).ToHashSet(StringComparer.Ordinal);
        var added = trackChanges.Where(t => t.Value.ValueKind == JsonValueKind.Object && !existing.Contains(t.Id!)).Select(t => t.Id!).ToList();

        // Records go into a track that is there, or that this save adds.
        if (recordChanges.Any(r => !removed.Contains(r.Track!) && !existing.Contains(r.Track!) && !added.Contains(r.Track!)))
            return SongRefusal.Invalid("unknownTrack", "records.track").ToResult();
        if (content.TrackIds.Count - content.TrackIds.Count(removed.Contains) + added.Count > quotas.Limits.MaxTracks)
            return SongRefusal.Quota("tooManyTracks", quotas.Limits.MaxTracks).ToResult();

        // D7, D8: what the save touches, worked out here and never taken from the client.
        var parts = new HashSet<string>(StringComparer.Ordinal);
        foreach (var track in trackChanges)
            parts.Add(track.Id!);
        foreach (var record in recordChanges)
            parts.Add(record.Track!);
        if (request.Head.ValueKind != JsonValueKind.Undefined || added.Count > 0 || removed.Count > 0)
            parts.Add(SongContentValidator.SongPart);
        if (request.Bars is not null)
        {
            parts.Add(SongContentValidator.SongPart);
            parts.UnionWith(content.TrackIds);
        }

        var userId = access.UserId!;
        var edit = new SongEdit(key, new EditorHolder(request.Origin, userId), access.UserName, parts);
        // While somebody holds a part, only they change it. One that is free is this save's from here on.
        if (editing.Claim(edit) is not { } gained)
            return SongRefusal.Held([.. editing.Elsewhere(key, edit.Holder).Where(other => parts.Contains(other.Part))]).ToResult();
        var isSaved = false;
        try
        {
            var (refusal, saved) = await StoreAsync(content, isNew, song, request, edit, added, removed, ct);
            if (saved is not { } made)
                return refusal!.ToResult();
            isSaved = true;
            editing.Saved(edit, made, removed, gained);
            return TypedResults.Json(new { version = made, gained });
        }
        finally
        {
            if (!isSaved)
                editing.NotSaved(edit, gained);
        }
    }

    /// <summary>Applies the save to the documents and stores them. The version it made, or why not.</summary>
    private async Task<(SongRefusal? Refusal, long? Version)> StoreAsync(
        SongContent content,
        bool isNew,
        Song song,
        SaveContentRequest request,
        SongEdit edit,
        List<string> added,
        HashSet<string> removed,
        CancellationToken ct)
    {
        var key = edit.Key;
        var version = content.Version;
        var trackChanges = request.Tracks ?? [];
        var recordChanges = request.Records ?? [];
        var touched = trackChanges.Select(t => t.Id!).Concat(recordChanges.Select(r => r.Track!)).Distinct(StringComparer.Ordinal).ToList();
        var stored = await session.LoadAsync<SongTrackContent>(touched.Select(id => SongTrackContent.IdOf(key, id)), ct);
        var recordsByTrack = recordChanges.ToLookup(r => r.Track!, StringComparer.Ordinal);
        var bytes = content.Bytes;

        foreach (var trackId in touched)
        {
            var track = stored.GetValueOrDefault(SongTrackContent.IdOf(key, trackId));
            if (removed.Contains(trackId))
            {
                if (track is null) continue;
                bytes -= track.Bytes;
                session.Delete(track);
                content.TrackIds.Remove(trackId);
                continue;
            }

            var isNewTrack = track is null;
            track ??= new SongTrackContent { Id = SongTrackContent.IdOf(key, trackId), SongId = song.Id!, TrackId = trackId };
            bytes -= track.Bytes;

            var props = trackChanges.FirstOrDefault(t => t.Id == trackId);
            if (props is not null)
                track.Props = props.Value.GetRawText();
            if (recordsByTrack.Contains(trackId))
            {
                var records = Parse(track.Records);
                foreach (var change in recordsByTrack[trackId])
                {
                    if (change.Value.ValueKind == JsonValueKind.Null) records.Remove(SongContentValidator.KeyOf(change));
                    else records[SongContentValidator.KeyOf(change)] = change.Value.GetRawText();
                }
                if (records.Count > quotas.Limits.MaxRecordsPerTrack)
                    return (SongRefusal.Quota("tooManyRecords", quotas.Limits.MaxRecordsPerTrack), null);
                track.Records = Serialize(records);
                track.RecordCount = records.Count;
            }

            track.Bytes = SongContentStore.SizeOf(track.Props) + SongContentStore.SizeOf(track.Records);
            bytes += track.Bytes;
            if (isNewTrack)
            {
                content.TrackIds.Add(trackId);
                await session.StoreAsync(track, track.Id!, ct);
            }
        }

        if (request.Head.ValueKind == JsonValueKind.Object)
        {
            var head = request.Head.GetRawText();
            bytes += SongContentStore.SizeOf(head) - SongContentStore.SizeOf(content.Head);
            content.Head = head;
            if (request.Head.TryGetProperty("bars", out var bars))
                song.Bars = bars.GetInt32();
        }

        if (await quotas.GrowthAsync(song, bytes, ct) is { } full)
            return (full, null);

        var now = time.GetUtcNow();
        content.Version = version + 1;
        content.Bytes = bytes;
        song.ContentBytes = bytes;
        song.TrackCount = content.TrackIds.Count;
        song.ModifiedAt = now;
        song.ModifiedBy = edit.Holder.UserId;
        if (isNew)
            await session.StoreAsync(content, string.Empty, content.Id!, ct);

        var changes = Changes(request);
        var save = new SongSave
        {
            Id = SongSave.IdOf(key, content.Version),
            SongId = song.Id!,
            Version = content.Version,
            UserId = edit.Holder.UserId!,
            UserName = edit.UserName,
            Origin = edit.Holder.Tab!,
            SaveId = request.SaveId,
            Changes = SongContentStore.SizeOf(changes) <= CadenzaLimits.MaxKeptSaveBytes ? changes : string.Empty,
            AtUtc = now.UtcDateTime,
        };
        await session.StoreAsync(save, string.Empty, save.Id, ct);
        if (content.Version > CadenzaLimits.KeptSaves
            && await session.LoadAsync<SongSave>(SongSave.IdOf(key, content.Version - CadenzaLimits.KeptSaves), ct) is { } oldest)
            session.Delete(oldest);

        try
        {
            // Once the store is asked, this has to know whether it did: the others need a stored save, also when the caller is gone.
            ct.ThrowIfCancellationRequested();
            await session.SaveChangesAsync(CancellationToken.None);
        }
        catch (SparkStoreConcurrencyException)
        {
            session.Clear();
            var current = await session.LoadAsync<SongContent>(SongContent.IdOf(key), ct);
            return (SongRefusal.Conflict(current?.Version ?? 0), null);
        }

        return (null, content.Version);
    }

    // ---------------------------------------------------------------- saves since

    public async Task<IResult> SavesAsync(string key, long since, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        if (reach.Error is { } error)
            return error;

        key = key.ToLowerInvariant();
        var version = (await session.LoadAsync<SongContent>(SongContent.IdOf(key), ct))?.Version ?? 0;
        if (since < 0 || since > version)
            return SongRefusal.Invalid("invalid", "since").ToResult();
        if (version - since > CadenzaLimits.KeptSaves)
            return SongRefusal.Gone(version).ToResult();

        var ids = Enumerable.Range(1, (int)(version - since)).Select(i => SongSave.IdOf(key, since + i)).ToList();
        var loaded = await session.LoadAsync<SongSave>(ids, ct);

        var saves = new List<SongSave>();
        var size = 0L;
        foreach (var id in ids)
        {
            if (loaded.GetValueOrDefault(id) is not { Changes.Length: > 0 } save)
                return SongRefusal.Gone(version).ToResult();
            size += save.Changes.Length;
            if (saves.Count > 0 && size > MaxSavesAnswerBytes)
                break;
            saves.Add(save);
        }

        return Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteNumber("version", version);
            writer.WriteStartArray("saves");
            foreach (var save in saves)
            {
                writer.WriteStartObject();
                writer.WriteNumber("version", save.Version);
                writer.WriteString("userId", save.UserId);
                writer.WriteString("userName", save.UserName);
                writer.WriteString("origin", save.Origin);
                writer.WriteString("saveId", save.SaveId);
                writer.WriteString("atUtc", DateTime.SpecifyKind(save.AtUtc, DateTimeKind.Utc));
                writer.WritePropertyName("changes");
                writer.WriteRawValue(save.Changes);
                writer.WriteEndObject();
            }
            writer.WriteEndArray();
            writer.WriteEndObject();
        });
    }

    // ---------------------------------------------------------------- copy

    public sealed record SongCopy(string? Id, SongRefusal? Refusal, IResult? Error);

    /// <summary>A copy of a song, the caller's own: its content and origin, not its members, invitations or link.</summary>
    public async Task<SongCopy> CopyAsync(string key, string? title, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        if (reach.Error is { } error)
            return new(null, null, error);
        var source = reach.Song!;
        var userId = access.UserId!;

        if (title is { Length: > 200 })
            return new(null, SongRefusal.Invalid("invalid", "title"), null);
        var snapshot = await contents.ReadAsync(key.ToLowerInvariant(), ct);
        var bytes = snapshot.Content?.Bytes ?? 0;
        if (await quotas.NewSongAsync(userId, bytes, ct) is { } full)
            return new(null, full, null);

        var now = time.GetUtcNow();
        var copy = new Song
        {
            Id = SongKeys.NewId(),
            Title = string.IsNullOrWhiteSpace(title) ? source.Title : title.Trim(),
            Composer = source.Composer,
            Arranger = source.Arranger,
            Description = source.Description,
            OriginSource = source.OriginSource,
            OriginUrl = source.OriginUrl,
            OriginLicence = source.OriginLicence,
            OriginDate = source.OriginDate,
            OriginDeclaration = source.OriginDeclaration,
            OwnerName = access.UserName,
            Bars = source.Bars,
            TrackCount = snapshot.Tracks.Count,
            ContentBytes = bytes,
            CreatedBy = userId,
            CreatedAt = now,
            ModifiedBy = userId,
            ModifiedAt = now,
        };
        await session.StoreAsync(copy, copy.Id, ct);

        if (snapshot.Content is { } content)
        {
            var copyKey = SongKeys.KeyOf(copy.Id);
            var head = new SongContent
            {
                Id = SongContent.IdOf(copyKey),
                SongId = copy.Id,
                Version = 1,
                Head = content.Head,
                TrackIds = [.. snapshot.Tracks.Select(t => t.TrackId)],
                Bytes = bytes,
            };
            await session.StoreAsync(head, head.Id, ct);
            foreach (var track in snapshot.Tracks)
            {
                var duplicate = new SongTrackContent
                {
                    Id = SongTrackContent.IdOf(copyKey, track.TrackId),
                    SongId = copy.Id,
                    TrackId = track.TrackId,
                    Props = track.Props,
                    Records = track.Records,
                    RecordCount = track.RecordCount,
                    Bytes = track.Bytes,
                };
                await session.StoreAsync(duplicate, duplicate.Id, ct);
            }
        }

        await session.SaveChangesAsync(ct);
        return new(copy.Id, null, null);
    }

    // ---------------------------------------------------------------- JSON

    private static Dictionary<string, string> Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetRawText(), StringComparer.Ordinal);
    }

    private static string Serialize(Dictionary<string, string> records)
        => Encoding.UTF8.GetString(Write(writer =>
        {
            writer.WriteStartObject();
            foreach (var (name, value) in records)
            {
                writer.WritePropertyName(name);
                writer.WriteRawValue(value);
            }
            writer.WriteEndObject();
        }));

    /// <summary>The changes of a save as they are told to other tabs: only what the request named.</summary>
    private static string Changes(SaveContentRequest request)
        => Encoding.UTF8.GetString(Write(writer =>
        {
            writer.WriteStartObject();
            if (request.Head.ValueKind == JsonValueKind.Object)
            {
                writer.WritePropertyName("head");
                request.Head.WriteTo(writer);
            }
            if (request.Bars is { } bars)
            {
                writer.WritePropertyName("bars");
                JsonSerializer.Serialize(writer, bars, JsonSerializerOptions.Web);
            }
            if (request.Tracks is { Count: > 0 } tracks)
            {
                writer.WritePropertyName("tracks");
                JsonSerializer.Serialize(writer, tracks, JsonSerializerOptions.Web);
            }
            if (request.Records is { Count: > 0 } records)
            {
                writer.WritePropertyName("records");
                JsonSerializer.Serialize(writer, records, JsonSerializerOptions.Web);
            }
            writer.WriteEndObject();
        }));

    private static byte[] Write(Action<Utf8JsonWriter> write)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
            write(writer);
        return buffer.WrittenSpan.ToArray();
    }

    private static IResult Json(Action<Utf8JsonWriter> write) => TypedResults.Bytes(Write(write), "application/json");
}

using System.Text;
using System.Text.Json;
using Mintbeats.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mintbeats.Services;

/// <summary>A song's content as it was at one version.</summary>
public sealed record SongSnapshot(SongContent? Content, IReadOnlyList<SongTrackContent> Tracks)
{
    public long Version => Content?.Version ?? 0;

    /// <summary>Writes <c>head</c> and <c>tracks</c> into an open JSON object.</summary>
    public void Write(Utf8JsonWriter writer)
    {
        writer.WritePropertyName("head");
        if (Content is { Head.Length: > 0 }) writer.WriteRawValue(Content.Head);
        else writer.WriteNullValue();

        writer.WriteStartArray("tracks");
        foreach (var track in Tracks)
        {
            writer.WriteStartObject();
            writer.WriteString("id", track.TrackId);
            writer.WritePropertyName("track");
            writer.WriteRawValue(track.Props);
            writer.WriteStartArray("records");
            using (var records = JsonDocument.Parse(track.Records))
            {
                foreach (var record in records.RootElement.EnumerateObject())
                {
                    // event/{clip}/{id} or clip/{id}; the ids hold no slash (SongContentValidator).
                    var parts = record.Name.Split('/');
                    writer.WriteStartObject();
                    writer.WriteString("kind", parts[0]);
                    if (parts.Length == 3) writer.WriteString("clip", parts[1]);
                    writer.WriteString("id", parts[^1]);
                    writer.WritePropertyName("value");
                    record.Value.WriteTo(writer);
                    writer.WriteEndObject();
                }
            }
            writer.WriteEndArray();
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }
}

/// <summary>Reads and removes a song's content. Writing is <see cref="SongContentService"/>'s.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongContentStore
{
    private const int PageSize = 256;

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkSession session;

    /// <summary>
    /// The head and the tracks of one version. They are several documents, so the head is read again afterwards: a save in
    /// between starts the read over.
    /// </summary>
    public async Task<SongSnapshot> ReadAsync(string songKey, CancellationToken ct)
    {
        SongSnapshot snapshot = new(null, []);
        for (var attempt = 0; attempt < 3; attempt++)
        {
            using var read = store.OpenSession();
            var content = await read.LoadAsync<SongContent>(SongContent.IdOf(songKey), ct);
            if (content is null)
                return new(null, []);

            var ids = content.TrackIds.Select(id => SongTrackContent.IdOf(songKey, id)).ToList();
            var loaded = await read.LoadAsync<SongTrackContent>(ids, ct);
            snapshot = new(content, [.. ids.Select(id => loaded.GetValueOrDefault(id)).OfType<SongTrackContent>()]);

            using var check = store.OpenSession();
            var now = await check.LoadAsync<SongContent>(SongContent.IdOf(songKey), ct);
            if (now?.Version == content.Version)
                break;
        }
        return snapshot;
    }

    // ---------------------------------------------------------------- fixed copies

    /// <summary>
    /// The key of a fixed copy (a named version, a published song). It is content under a key that no song has, so nothing
    /// but the document that holds the key leads to it.
    /// </summary>
    public static string NewCopyKey() => Guid.NewGuid().ToString("D");

    /// <summary>
    /// Writes <paramref name="snapshot"/> as the content under <paramref name="toKey"/>, in the request's session: it is
    /// stored with the caller's save.
    /// </summary>
    public async Task StoreCopyAsync(SongSnapshot snapshot, string toKey, string songId, CancellationToken ct)
    {
        if (snapshot.Content is not { } content)
            return;
        var head = new SongContent
        {
            Id = SongContent.IdOf(toKey),
            SongId = songId,
            Version = 1,
            Format = content.Format,
            Head = content.Head,
            TrackIds = [.. snapshot.Tracks.Select(t => t.TrackId)],
            Bytes = content.Bytes,
        };
        await session.StoreAsync(head, head.Id, ct);
        foreach (var track in snapshot.Tracks)
        {
            var duplicate = new SongTrackContent
            {
                Id = SongTrackContent.IdOf(toKey, track.TrackId),
                SongId = songId,
                TrackId = track.TrackId,
                Props = track.Props,
                Records = track.Records,
                RecordCount = track.RecordCount,
                Bytes = track.Bytes,
            };
            await session.StoreAsync(duplicate, duplicate.Id, ct);
        }
    }

    /// <summary>Removes the content under a key, with what it says about its recordings: a song's, or a fixed copy's.</summary>
    public async Task DeleteCopyAsync(string key, CancellationToken ct)
    {
        await DeleteByPrefixAsync<SongTrackContent>(SongTrackContent.PrefixOf(key), ct);
        // The files go with the sweep, once nothing has them any more (AudioSweep).
        await DeleteByPrefixAsync<SongAudio>(SongAudio.PrefixOf(key), ct);
        using var delete = store.OpenSession();
        if (await delete.LoadAsync<SongContent>(SongContent.IdOf(key), ct) is not { } content)
            return;
        delete.Delete(content);
        await delete.SaveChangesAsync(ct);
    }

    /// <summary>Takes a song out of the gallery with its copy. A removal's record stays (Moderation's), so it can't come back.</summary>
    public async Task DeletePublicationAsync(string songKey, CancellationToken ct)
    {
        using var delete = store.OpenSession();
        if (await delete.LoadAsync<Publication>(Publication.IdOf(songKey), ct) is not { } publication)
            return;
        // The copy first: a retry still finds the publication whose copy is left.
        await DeleteCopyAsync(publication.ContentKey, ct);
        delete.Delete(publication);
        await delete.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Removes the content, the kept saves, the named versions, the publication, the members and the invitations of a song
    /// that is gone.
    /// </summary>
    public async Task DeleteAllOfAsync(string songId, CancellationToken ct)
    {
        var key = SongKeys.KeyOf(songId);

        await DeletePublicationAsync(key, ct);
        foreach (var version in await session.LoadStartingWithAsync<SongVersion>(SongVersion.PrefixOf(key), 0, 1024, cancellationToken: ct))
        {
            await DeleteCopyAsync(version.ContentKey, ct);
            session.Delete(version);
        }
        await DeleteCopyAsync(key, ct);
        await DeleteByPrefixAsync<SongSave>(SongSave.PrefixOf(key), ct);

        var wait = TimeSpan.FromSeconds(10);
        foreach (var member in await session.ToListAsync(session.Query<SongMember>(wait).Where(m => m.SongId == songId), ct))
            session.Delete(member);
        foreach (var invitation in await session.ToListAsync(session.Query<SongInvitation>(wait).Where(i => i.SongId == songId), ct))
            session.Delete(invitation);
        await session.SaveChangesAsync(ct);
    }

    private async Task DeleteByPrefixAsync<T>(string prefix, CancellationToken ct) where T : class
    {
        // Each page is deleted before the next is read, so the next page starts at the front again.
        while (true)
        {
            using var delete = store.OpenSession();
            var page = await delete.LoadStartingWithAsync<T>(prefix, 0, PageSize, cancellationToken: ct);
            if (page.Count == 0)
                return;
            foreach (var document in page)
                delete.Delete(document);
            await delete.SaveChangesAsync(ct);
        }
    }

    public static long SizeOf(string json) => Encoding.UTF8.GetByteCount(json);
}

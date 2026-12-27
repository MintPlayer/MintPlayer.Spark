using System.Buffers;
using System.Text.Json;
using Mintbeats.Entities;
using Mintbeats.Indexes;
using Mintbeats.LookupReferences;
using Mintbeats.Security;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Moderation;
using MintPlayer.Spark.Moderation.Documents;

namespace Mintbeats.Services;

/// <summary>
/// The gallery (docs/mintbeats_PRD.md §4.6 and §8.1): publish a song as a fixed copy, read one, withdraw it, make a remix of it.
/// The list and its search are Spark's own query on <c>Publication</c>; reports and removal are Moderation's.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class GalleryService
{
    private const int MaxListed = 200;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly SongOwnerQuotas quotas;
    [Inject] private readonly SongAudioStore audio;
    [Inject] private readonly ISparkModeration moderation;
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly TimeProvider time;

    public bool IsOpen => GalleryMembership.IsOpen(configuration);

    /// <summary>Whether the caller sees a song that was removed: its author, and whoever may remove one.</summary>
    public Task<bool> ModeratesAsync() => permissions.IsAllowedAsync(ModerationRights.Remove, nameof(Publication));

    // ---------------------------------------------------------------- publish

    /// <summary>What the form starts with: what was said the last time, or else what the song's page says.</summary>
    public async Task<(PublishRequest? Start, IResult? Error)> StartAsync(string songKey, CancellationToken ct)
    {
        var reach = await access.ReachAsync(songKey, ESongRole.Owner, ct);
        if (reach.Error is { } error)
            return (null, error);
        var song = reach.Song!;
        var name = (await session.LoadAsync<GalleryProfile>(GalleryProfile.IdOf(access.UserId!), ct))?.Name;

        return await session.LoadAsync<Publication>(Publication.IdOf(songKey), ct) is { } published
            ? (new PublishRequest
            {
                Title = published.Title,
                AuthorName = name,
                Description = published.Description,
                Genre = published.Genre,
                Origin = published.Origin,
                Composer = published.Composer,
                Arranger = published.Arranger,
                OriginSource = published.OriginSource,
                OriginUrl = published.OriginUrl,
                Licence = published.Licence,
                AllowRemix = published.AllowRemix,
            }, null)
            : (new PublishRequest
            {
                Title = song.Title,
                AuthorName = name,
                Description = song.Description,
                Composer = song.Composer,
                Arranger = song.Arranger,
                OriginSource = song.OriginSource,
                OriginUrl = song.OriginUrl,
                Licence = song.RemixOfLicence,
            }, null);
    }

    /// <summary>
    /// Puts the song as the server has it now in the gallery, or replaces what is there. The refusals come before the first
    /// write; the copy and the publication are one save.
    /// </summary>
    public async Task<(SongRefusal? Refusal, IResult? Error)> PublishAsync(string songKey, PublishRequest request, CancellationToken ct)
    {
        if (!IsOpen)
            return (new(StatusCodes.Status403Forbidden, new("galleryClosed")), null);
        var reach = await access.ReachAsync(songKey, ESongRole.Owner, ct);
        if (reach.Error is { } error)
            return (null, error);
        var song = reach.Song!;
        var userId = access.UserId!;
        songKey = SongKeys.KeyOf(song.Id!);

        // A statement about rights comes from somebody who can be reached.
        if (await session.LoadAsync<SparkUser>(userId, ct) is not { EmailConfirmed: true, Email.Length: > 0 })
            return (new(StatusCodes.Status403Forbidden, new("confirmEmailToPublish")), null);
        if (GalleryRules.Check(request, song.RemixOfLicence) is { } invalid)
            return (invalid, null);

        var snapshot = await contents.ReadAsync(songKey, ct);
        if (snapshot.Content is null || snapshot.Tracks.All(t => t.RecordCount == 0))
            return (SongRefusal.Invalid("nothingToPublish"), null);

        var id = Publication.IdOf(songKey);
        var stored = await session.LoadAsync<Publication>(id, ct);
        var publication = stored ?? new Publication { Id = id, SongId = song.Id! };
        var bytes = snapshot.Content.Bytes;
        if (await quotas.KeepAsync(userId, bytes - (stored?.Bytes ?? 0), ct) is { } full)
            return (full, null);
        var (recordings, noAudio) = await audio.ForCopyAsync(snapshot, userId, publish: true, ct);
        if (noAudio is not null)
            return (noAudio, null);

        // Refuses a suspended account, a locked or removed song and too many songs a day; stamps author and time.
        await moderation.EnsureMayPostAsync(publication, id, ct);

        var profileId = GalleryProfile.IdOf(userId);
        var profile = await session.LoadAsync<GalleryProfile>(profileId, ct);
        if (profile is null)
            await session.StoreAsync(profile = new GalleryProfile { Id = Id<GalleryProfile>.FromTrusted(profileId), UserId = userId }, profileId, ct);
        profile.Name = request.AuthorName!.Trim();

        var now = time.GetUtcNow();
        var before = stored?.ContentKey;
        var licence = request.Licence!.Value;
        publication.Title = request.Title!.Trim();
        publication.Description = Text(request.Description);
        publication.Genre = request.Genre!.Value;
        publication.Origin = request.Origin!.Value;
        publication.Composer = Text(request.Composer);
        publication.Arranger = Text(request.Arranger);
        publication.OriginSource = Text(request.OriginSource);
        publication.OriginUrl = Text(request.OriginUrl);
        publication.Licence = licence;
        publication.AllowRemix = GalleryRules.AllowsRemix(licence, request.AllowRemix);
        publication.Bars = song.Bars;
        publication.TrackCount = snapshot.Tracks.Count;
        publication.RemixOfId = song.RemixOfId;
        publication.RemixOfTitle = song.RemixOfTitle;
        publication.RemixOfAuthor = song.RemixOfAuthor;
        publication.Profile = Id<GalleryProfile>.FromTrusted(profileId);
        // The counter exists from now on, not from the first like: on a relational store the reference is a foreign key.
        var tally = ModerationIds.Tally(id);
        if (await session.LoadAsync<ModerationTally>(tally.Value, ct) is null)
            await session.StoreAsync(new ModerationTally { Id = tally, TargetId = id }, tally.Value, ct);
        publication.Tally = tally;
        publication.Bytes = bytes;
        publication.PublishedAt = now;
        publication.DeclaredAt = now;
        publication.ContentKey = SongContentStore.NewCopyKey();
        await contents.StoreCopyAsync(snapshot, publication.ContentKey, song.Id!, ct);
        await audio.CopyAsync(recordings, publication.ContentKey, song.Id!, userId, ct);
        if (stored is null)
            await session.StoreAsync(publication, string.Empty, id, ct);
        // A patch, not the loaded song: an editor may be saving into it right now.
        session.PatchSet<Song, DateTimeOffset?>(song.Id!, s => s.PublishedAt, now);
        await session.SaveChangesAsync(ct);

        if (before is { Length: > 0 })
            await contents.DeleteCopyAsync(before, ct);
        return (null, null);
    }

    private static string? Text(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    // ---------------------------------------------------------------- withdraw

    /// <summary>The author takes the song out of the gallery. Remixes keep the name of it.</summary>
    public async Task<IResult> WithdrawAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId)
            return TypedResults.Unauthorized();
        if (!SongKeys.IsKey(key) || await session.LoadAsync<Publication>(Publication.IdOf(key), ct) is not { } publication || publication.AuthorId != userId)
            return TypedResults.NotFound();

        var songId = publication.SongId;
        await contents.DeletePublicationAsync(SongKeys.KeyOf(songId), ct);
        if (await session.ExistsAsync(typeof(Song), songId, ct))
        {
            session.PatchSet<Song, DateTimeOffset?>(songId, s => s.PublishedAt, null);
            await session.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }

    // ---------------------------------------------------------------- read

    /// <summary>The published song, for a caller who may see it; null for everybody else, whatever the reason.</summary>
    private async Task<Publication?> FindAsync(string key, CancellationToken ct)
    {
        if (!IsOpen || !SongKeys.IsKey(key) || await session.LoadAsync<Publication>(Publication.IdOf(key), ct) is not { } publication)
            return null;
        return publication.RemovedAt is null
            || (access.UserId is { } userId && publication.AuthorId == userId)
            || await ModeratesAsync()
            ? publication
            : null;
    }

    /// <summary>Where the music of a published song is, for a caller who may see it; null for everybody else.</summary>
    public async Task<string?> ContentKeyAsync(string key, CancellationToken ct) => (await FindAsync(key, ct))?.ContentKey;

    /// <summary>
    /// The anonymous read of a published song: the music, its credits and the names, never an account.
    /// </summary>
    public async Task<IResult> GetAsync(string key, HttpContext http, CancellationToken ct)
    {
        if (await FindAsync(key, ct) is not { } publication)
            return TypedResults.NotFound();

        var snapshot = await contents.ReadAsync(publication.ContentKey, ct);
        var profile = publication.Profile is { } profileId ? await session.LoadAsync<GalleryProfile>(profileId.Value, ct) : null;
        var original = publication.RemixOfId is { } originalId ? await FindAsync(Publication.KeyOf(originalId), ct) : null;
        var publicationId = publication.Id!;
        var remixes = await session.ToListAsync(
            session.Query<VPublication, Publications_Gallery>()
                .Where(p => p.RemixOfId == publicationId && p.RemovedAt == null)
                .OrderByDescending(p => p.PublishedAt)
                .Take(20), ct);

        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteString("id", publicationId);
            writer.WriteString("title", publication.Title);
            writer.WriteString("description", publication.Description);
            writer.WriteString("composer", publication.Composer);
            writer.WriteString("arranger", publication.Arranger);
            writer.WriteString("genre", publication.Genre.ToString());
            writer.WriteString("licence", publication.Licence.ToString());
            writer.WriteBoolean("allowRemix", publication.AllowRemix);
            writer.WriteString("origin", publication.Origin.ToString());
            writer.WriteString("originSource", publication.OriginSource);
            writer.WriteString("originUrl", publication.OriginUrl);
            if (publication.PublishedAt is { } at) writer.WriteString("publishedAt", at);
            writer.WriteBoolean("removed", publication.RemovedAt is not null);
            writer.WriteBoolean("mine", access.UserId is { } me && publication.AuthorId == me);
            writer.WriteStartObject("author");
            writer.WriteString("key", profile is null ? null : KeyOf(profile));
            writer.WriteString("name", profile?.Name);
            writer.WriteEndObject();
            if (publication.RemixOfTitle is { } remixOf)
            {
                writer.WriteStartObject("remixOf");
                // No link to a song that is withdrawn or removed.
                writer.WriteString("key", original is null ? null : Publication.KeyOf(original.Id!));
                writer.WriteString("title", remixOf);
                writer.WriteString("author", publication.RemixOfAuthor);
                writer.WriteEndObject();
            }
            WriteList(writer, "remixes", remixes);
            snapshot.Write(writer);
            writer.WriteEndObject();
        }

        // What was withdrawn or removed must not live on in a cache.
        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Bytes(buffer.WrittenSpan.ToArray(), "application/json");
    }

    private static void WriteList(Utf8JsonWriter writer, string name, IEnumerable<VPublication> rows)
    {
        writer.WriteStartArray(name);
        foreach (var row in rows)
        {
            writer.WriteStartObject();
            writer.WriteString("key", Publication.KeyOf(row.Id!));
            writer.WriteString("title", row.Title);
            writer.WriteString("composer", row.Composer);
            writer.WriteString("author", row.AuthorName);
            writer.WriteNumber("likes", row.Likes);
            writer.WriteBoolean("removed", row.RemovedAt is not null);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }

    // ---------------------------------------------------------------- the author's page

    private static string KeyOf(GalleryProfile profile) => profile.Id.Value[(profile.Id.Value.IndexOf('/') + 1)..];

    /// <summary>Somebody's page: what they say about themselves and what they published.</summary>
    public async Task<IResult> GetProfileAsync(string key, HttpContext http, CancellationToken ct)
    {
        if (!IsOpen || !SongKeys.IsKey(key) || await session.LoadAsync<GalleryProfile>("galleryprofiles/" + key.ToLowerInvariant(), ct) is not { } profile)
            return TypedResults.NotFound();

        var isMine = access.UserId is { } userId && profile.UserId == userId;
        var moderates = await ModeratesAsync();
        var ownerId = profile.UserId;
        var query = session.Query<VPublication, Publications_Gallery>().Where(p => p.AuthorId == ownerId);
        if (!isMine && !moderates)
            query = query.Where(p => p.RemovedAt == null);
        var songs = await session.ToListAsync(query.OrderByDescending(p => p.PublishedAt).Take(MaxListed), ct);

        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteString("name", profile.Name);
            writer.WriteString("about", profile.About);
            writer.WriteBoolean("mayEdit", isMine || moderates);
            WriteList(writer, "songs", songs);
            writer.WriteEndObject();
        }
        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Bytes(buffer.WrittenSpan.ToArray(), "application/json");
    }

    /// <summary>Changes a page: its owner, or a moderator when what it says can't stay.</summary>
    public async Task<IResult> SaveProfileAsync(string key, ProfileRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId)
            return TypedResults.Unauthorized();
        if (!IsOpen || !SongKeys.IsKey(key) || await session.LoadAsync<GalleryProfile>("galleryprofiles/" + key.ToLowerInvariant(), ct) is not { } profile
            || (profile.UserId != userId && !await ModeratesAsync()))
            return TypedResults.NotFound();
        if (GalleryRules.CheckName(request.Name) is { } refusal)
            return refusal.ToResult();
        if (request.About?.Length > GalleryRules.MaxText)
            return new SongRefusal(StatusCodes.Status400BadRequest, new("textTooLong", nameof(request.About), GalleryRules.MaxText)).ToResult();

        profile.Name = request.Name!.Trim();
        profile.About = Text(request.About);
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    // ---------------------------------------------------------------- remix

    /// <summary>A song of the caller's own, starting from a published one, that names where it came from (D34).</summary>
    public async Task<IResult> RemixAsync(string key, CancellationToken ct)
    {
        if (access.UserId is not { } userId)
            return TypedResults.Unauthorized();
        if (await FindAsync(key, ct) is not { RemovedAt: null } publication)
            return TypedResults.NotFound();
        if (!publication.AllowRemix && publication.AuthorId != userId)
            return new SongRefusal(StatusCodes.Status403Forbidden, new("remixNotAllowed")).ToResult();

        var snapshot = await contents.ReadAsync(publication.ContentKey, ct);
        var bytes = snapshot.Content?.Bytes ?? 0;
        if (await quotas.NewSongAsync(userId, bytes, ct) is { } full)
            return full.ToResult();
        var (recordings, noRoom) = await audio.ForCopyAsync(snapshot, userId, publish: false, ct);
        if (noRoom is not null)
            return noRoom.ToResult();

        var author = publication.Profile is { } profileId ? await session.LoadAsync<GalleryProfile>(profileId.Value, ct) : null;
        var now = time.GetUtcNow();
        var song = new Song
        {
            Id = SongKeys.NewId(),
            Title = publication.Title,
            Composer = publication.Composer,
            Arranger = publication.Arranger,
            OriginSource = publication.OriginSource,
            OriginUrl = publication.OriginUrl,
            RemixOfId = publication.Id,
            RemixOfTitle = publication.Title,
            RemixOfAuthor = author?.Name,
            RemixOfLicence = publication.Licence,
            OwnerName = access.UserName,
            Bars = publication.Bars,
            TrackCount = publication.TrackCount,
            ContentBytes = bytes,
            CreatedBy = userId,
            CreatedAt = now,
            ModifiedBy = userId,
            ModifiedAt = now,
        };
        await session.StoreAsync(song, song.Id, ct);
        await contents.StoreCopyAsync(snapshot, SongKeys.KeyOf(song.Id), song.Id, ct);
        await audio.CopyAsync(recordings, SongKeys.KeyOf(song.Id), song.Id, userId, ct);
        await session.SaveChangesAsync(ct);
        return TypedResults.Json(new { id = song.Id, key = SongKeys.KeyOf(song.Id) });
    }

    // ---------------------------------------------------------------- an account that goes

    /// <summary>What <paramref name="userId"/> published, from storage: an account's own data, whatever the gallery's door.</summary>
    public async Task<List<Publication>> PublishedByAsync(string userId, CancellationToken ct)
    {
        using var read = store.OpenSession();
        return await read.ToListAsync(read.Query<Publication, Publications_Gallery>(TimeSpan.FromSeconds(10)).Where(p => p.AuthorId == userId), ct);
    }
}

/// <summary>PUT a gallery page.</summary>
public sealed class ProfileRequest
{
    public string? Name { get; set; }
    public string? About { get; set; }
}

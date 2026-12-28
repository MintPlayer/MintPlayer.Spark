using System.Text.Json;
using Mintbeats.Entities;
using Mintbeats.Indexes;
using Mintbeats.LookupReferences;
using Microsoft.Net.Http.Headers;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Sharing;

namespace Mintbeats.Services;

/// <summary>
/// The recordings of songs (docs/mintbeats_PRD.md D55-D59): add one, list them, play one, remove one. A file opens only through
/// the song, link or published song that has it; every refusal is the same 404.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongAudioService
{
    public const int MaxName = 100;
    private const string ContentType = "audio/ogg";

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongAudioStore audio;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly AudioFiles files;
    [Inject] private readonly GalleryService gallery;
    [Inject] private readonly ISparkShareLinks links;
    [Inject] private readonly SongOwnerQuotas quotas;
    [Inject] private readonly TimeProvider time;

    // ---------------------------------------------------------------- add

    /// <summary>Adds the request's body to a song, for its owner's storage. The same file again changes nothing.</summary>
    public async Task<IResult> AddAsync(string key, string? name, string? rights, string? source, HttpRequest request, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return error;
        if (!files.IsOn)
            return new SongRefusal(StatusCodes.Status403Forbidden, new("audioOff")).ToResult();
        if (name?.Trim() is not { Length: > 0 and <= MaxName } title)
            return SongRefusal.Invalid("audioName", "name").ToResult();
        if (!Enum.TryParse<EAudioRights>(rights, ignoreCase: false, out var declared) || !Enum.IsDefined(declared) || char.IsDigit(rights![0]))
            return SongRefusal.Invalid("audioRights", "rights").ToResult();
        if (source is not ("file" or "microphone"))
            return SongRefusal.Invalid("audioSource", "source").ToResult();

        var song = reach.Song!;
        key = SongKeys.KeyOf(song.Id!);
        using var incoming = await files.ReceiveAsync(request.Body, MintbeatsLimits.MaxAudioBytes, ct);
        if (incoming is null)
            return SongRefusal.Quota("audioTooLarge", MintbeatsLimits.MaxAudioBytes).ToResult();
        OggOpusInfo? info;
        await using (var file = File.OpenRead(incoming.Path))
            info = OggOpus.Read(file);
        if (info is null)
            return SongRefusal.Invalid("audioUnreadable").ToResult();
        if (info.Seconds > MintbeatsLimits.MaxAudioSeconds)
            return SongRefusal.Quota("audioTooLong", MintbeatsLimits.MaxAudioSeconds / 60).ToResult();

        if (await audio.IsBlockedAsync(incoming.Hash, ct))
            return new SongRefusal(StatusCodes.Status403Forbidden, new("audioBlocked")).ToResult();

        var id = SongAudio.IdOf(key, incoming.Hash);
        var stored = await session.LoadAsync<SongAudio>(id, ct);
        if (stored is null)
        {
            if (await audio.RoomAsync(song.CreatedBy!, [(incoming.Hash, incoming.Bytes)], ct) is { } full)
                return full.ToResult();
            stored = new SongAudio
            {
                Id = id,
                SongId = song.Id!,
                ContentKey = key,
                Hash = incoming.Hash,
                OwnerId = song.CreatedBy!,
                Name = title,
                Bytes = incoming.Bytes,
                Seconds = info.Seconds,
                Channels = info.Channels,
                Rights = declared,
                IsFromFile = source == "file",
                DeclaredBy = access.UserId!,
                DeclaredAtUtc = time.GetUtcNow().UtcDateTime,
            };
            await session.StoreAsync(stored, id, ct);
        }
        // The file before the document: a document never names a file that is not there.
        if (!files.Keep(incoming))
            return new SongRefusal(StatusCodes.Status507InsufficientStorage, new("audioServerFull")).ToResult();
        await session.SaveChangesAsync(ct);
        return TypedResults.Json(Shape(stored, isUsed: false));
    }

    private static object Shape(SongAudio file, bool isUsed) => new
    {
        file = file.Hash,
        name = file.Name,
        seconds = file.Seconds,
        bytes = file.Bytes,
        rights = file.Rights.ToString(),
        isFromFile = file.IsFromFile,
        isUsed,
    };

    // ---------------------------------------------------------------- list, remove

    /// <summary>The song's recordings, whether each is still in it or in a version of it, and what the owner has left.</summary>
    public async Task<IResult> ListAsync(string key, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        if (reach.Error is { } error)
            return error;
        var song = reach.Song!;
        key = SongKeys.KeyOf(song.Id!);
        var used = await UsedAsync(key, ct);
        return TypedResults.Json(new
        {
            isOn = files.IsOn,
            files = (await audio.OfAsync(key, ct)).OrderBy(a => a.DeclaredAtUtc).Select(a => Shape(a, used.Contains(a.Hash))),
            usedBytes = await audio.TakenAsync(song.CreatedBy!, ct),
            maxBytes = quotas.Limits.MaxAudioBytes,
        });
    }

    public async Task<IResult> RemoveAsync(string key, string hash, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Editor, ct);
        if (reach.Error is { } error)
            return error;
        key = SongKeys.KeyOf(reach.Song!.Id!);
        if (!AudioFiles.IsHash(hash) || await session.LoadAsync<SongAudio>(SongAudio.IdOf(key, hash), ct) is not { } stored)
            return TypedResults.NotFound();
        if ((await UsedAsync(key, ct)).Contains(hash))
            return new SongRefusal(StatusCodes.Status409Conflict, new("audioInUse")).ToResult();
        // The file itself goes with the sweep: another song may have it.
        session.Delete(stored);
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    /// <summary>The recordings that the song or one of its named versions plays.</summary>
    private async Task<HashSet<string>> UsedAsync(string key, CancellationToken ct)
    {
        var used = SongAudioStore.FilesOf(await contents.ReadAsync(key, ct));
        foreach (var version in await session.LoadStartingWithAsync<SongVersion>(SongVersion.PrefixOf(key), 0, 1024, cancellationToken: ct))
            used.UnionWith(SongAudioStore.FilesOf(await contents.ReadAsync(version.ContentKey, ct)));
        return used;
    }

    // ---------------------------------------------------------------- play

    /// <summary>For the song's owner and members.</summary>
    public async Task<IResult> GetAsync(string key, string hash, HttpContext http, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Viewer, ct);
        return reach.Error ?? await FileAsync(SongKeys.KeyOf(reach.Song!.Id!), hash, http, ct);
    }

    /// <summary>For whoever has the link to play the song.</summary>
    public async Task<IResult> PlayAsync(string key, string token, string hash, HttpContext http, CancellationToken ct)
        => SongKeys.IsKey(key) && await links.IsValidAsync(nameof(Song), SongKeys.IdOf(key), token, ct)
            ? await FileAsync(key.ToLowerInvariant(), hash, http, ct)
            : TypedResults.NotFound();

    /// <summary>For whoever may see the published song.</summary>
    public async Task<IResult> PublishedAsync(string key, string hash, HttpContext http, CancellationToken ct)
        => await gallery.ContentKeyAsync(key, ct) is { } contentKey ? await FileAsync(contentKey, hash, http, ct) : TypedResults.NotFound();

    private async Task<IResult> FileAsync(string contentKey, string hash, HttpContext http, CancellationToken ct)
    {
        if (!AudioFiles.IsHash(hash)
            || await session.LoadAsync<SongAudio>(SongAudio.IdOf(contentKey, hash), ct) is null
            || files.Find(hash) is not { } path)
            return TypedResults.NotFound();
        // Asked again each time, because the right to hear it can end; a file that is the same costs nothing then.
        http.Response.Headers.CacheControl = "private, no-cache";
        return TypedResults.PhysicalFile(path, ContentType, entityTag: new EntityTagHeaderValue($"\"{hash}\""));
    }
}

/// <summary>Which content has which recordings, and what they take. The files themselves are <see cref="AudioFiles"/>'.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongAudioStore
{
    private const int PageSize = 1024;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongOwnerQuotas quotas;

    public async Task<IReadOnlyList<SongAudio>> OfAsync(string contentKey, CancellationToken ct)
    {
        var all = new List<SongAudio>();
        for (var start = 0; ; start += PageSize)
        {
            var page = await session.LoadStartingWithAsync<SongAudio>(SongAudio.PrefixOf(contentKey), start, PageSize, cancellationToken: ct);
            all.AddRange(page);
            if (page.Count < PageSize)
                return all;
        }
    }

    /// <summary>The recordings that this content plays: the one thing the server reads out of the music besides the bars.</summary>
    public static HashSet<string> FilesOf(SongSnapshot snapshot)
    {
        var files = new HashSet<string>(StringComparer.Ordinal);
        foreach (var track in snapshot.Tracks)
        {
            // A recording can be a track's instrument as well (D60): sample:{hash}:{key}.
            using (var props = JsonDocument.Parse(track.Props))
            {
                if (props.RootElement.ValueKind == JsonValueKind.Object
                    && props.RootElement.TryGetProperty("instrument", out var instrument) && instrument.ValueKind == JsonValueKind.String
                    && instrument.GetString()!.Split(':') is ["sample", var sample, _] && AudioFiles.IsHash(sample))
                    files.Add(sample);
            }
            using var records = JsonDocument.Parse(track.Records);
            foreach (var record in records.RootElement.EnumerateObject())
            {
                if (record.Name.StartsWith("clip/", StringComparison.Ordinal)
                    && record.Value.ValueKind == JsonValueKind.Object
                    && record.Value.TryGetProperty("audio", out var audio) && audio.ValueKind == JsonValueKind.Object
                    && audio.TryGetProperty("file", out var file) && file.ValueKind == JsonValueKind.String
                    && file.GetString() is { } hash && AudioFiles.IsHash(hash))
                    files.Add(hash);
            }
        }
        return files;
    }

    /// <summary>What the account's recordings take, each file once.</summary>
    public async Task<long> TakenAsync(string ownerId, CancellationToken ct) => (await FilesByOwnerAsync(ownerId, ct)).Sum(f => f.Bytes);

    private async Task<List<AudioByOwner>> FilesByOwnerAsync(string ownerId, CancellationToken ct)
        => await session.ToListAsync(session.Query<AudioByOwner, Audio_ByOwner>(TimeSpan.FromSeconds(5)).Where(a => a.OwnerId == ownerId), ct);

    /// <summary>Whether the account has room for these files. One that it has already takes nothing.</summary>
    public async Task<SongRefusal?> RoomAsync(string ownerId, IReadOnlyCollection<(string Hash, long Bytes)> more, CancellationToken ct)
    {
        if (more.Count == 0)
            return null;
        var own = await FilesByOwnerAsync(ownerId, ct);
        var has = own.Select(f => f.Hash).ToHashSet(StringComparer.Ordinal);
        var added = more.Where(f => !has.Contains(f.Hash)).Sum(f => f.Bytes);
        var limit = quotas.Limits.MaxAudioBytes;
        return added > 0 && own.Sum(f => f.Bytes) + added > limit ? SongRefusal.Quota("audioFull", limit / (1024 * 1024)) : null;
    }

    /// <summary>Whether a moderator removed a song with this file (D59).</summary>
    public async Task<bool> IsBlockedAsync(string hash, CancellationToken ct)
        => (await session.LoadStartingWithAsync<BlockedAudio>(BlockedAudio.PrefixOf(hash), 0, 1, cancellationToken: ct)).Count > 0;

    /// <summary>
    /// The recordings that a copy of this content takes along, or why it can't have them. <paramref name="publish"/>: none that
    /// a moderator removed.
    /// </summary>
    public async Task<(IReadOnlyList<SongAudio> Files, SongRefusal? Refusal)> ForCopyAsync(SongSnapshot snapshot, string ownerId, bool publish, CancellationToken ct)
    {
        var used = FilesOf(snapshot);
        if (used.Count == 0 || snapshot.Content is not { } content)
            return ([], null);
        var files = (await OfAsync(SongKeys.LastPart(content.Id!), ct)).Where(a => used.Contains(a.Hash)).ToList();
        if (publish)
        {
            foreach (var file in files)
            {
                if (await IsBlockedAsync(file.Hash, ct))
                    return ([], new(StatusCodes.Status403Forbidden, new("audioBlocked")));
            }
        }
        return (files, await RoomAsync(ownerId, [.. files.Select(f => (f.Hash, f.Bytes))], ct));
    }

    /// <summary>Gives the content under <paramref name="toKey"/> these recordings, in the request's session.</summary>
    public async Task CopyAsync(IReadOnlyList<SongAudio> files, string toKey, string songId, string ownerId, CancellationToken ct)
    {
        foreach (var file in files)
        {
            var copy = new SongAudio
            {
                Id = SongAudio.IdOf(toKey, file.Hash),
                SongId = songId,
                ContentKey = toKey,
                Hash = file.Hash,
                OwnerId = ownerId,
                Name = file.Name,
                Bytes = file.Bytes,
                Seconds = file.Seconds,
                Channels = file.Channels,
                Rights = file.Rights,
                IsFromFile = file.IsFromFile,
                DeclaredBy = file.DeclaredBy,
                DeclaredAtUtc = file.DeclaredAtUtc,
            };
            await session.StoreAsync(copy, copy.Id, ct);
        }
    }
}

/// <summary>Files of a song that a moderator removes are not taken again, until an appeal is granted (D59).</summary>
[Register(typeof(IModerationDecisionHandler), ServiceLifetime.Scoped)]
public sealed partial class RemovedAudio : IModerationDecisionHandler
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly TimeProvider time;

    public Task RemovedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => FollowAsync(removal.TargetId, cancellationToken);

    public Task ReinstatedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => FollowAsync(removal.TargetId, cancellationToken);

    public Task AppealDeclinedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => Task.CompletedTask;

    public Task NoticeReceivedAsync(ModerationNotice notice, CancellationToken cancellationToken) => Task.CompletedTask;

    public Task NoticeDecidedAsync(ModerationNotice notice, bool upheld, CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>
    /// The decisions come by message, after they were made, and one can come twice. So the song's present state counts, not
    /// which message this is.
    /// </summary>
    private async Task FollowAsync(string targetId, CancellationToken ct)
    {
        using var session = store.OpenSession();
        if (!targetId.StartsWith(Publication.Prefix, StringComparison.OrdinalIgnoreCase))
            return;
        var publication = await session.LoadAsync<Publication>(targetId, ct);
        if (publication?.RemovedAt is not null)
        {
            var key = Publication.KeyOf(targetId);
            foreach (var file in await session.LoadStartingWithAsync<SongAudio>(SongAudio.PrefixOf(publication.ContentKey), 0, 1024, cancellationToken: ct))
            {
                var id = BlockedAudio.IdOf(file.Hash, key);
                if (await session.LoadAsync<BlockedAudio>(id, ct) is null)
                    await session.StoreAsync(new BlockedAudio { Id = id, PublicationKey = key, AtUtc = time.GetUtcNow().UtcDateTime }, id, ct);
            }
        }
        else if (publication is not null)
        {
            // Not by the files that the song has now: its author may have published it again without one of them meanwhile.
            var key = Publication.KeyOf(targetId);
            foreach (var blocked in await session.ToListAsync(session.Query<BlockedAudio>(TimeSpan.FromSeconds(10)).Where(b => b.PublicationKey == key), ct))
                session.Delete(blocked);
        }
        await session.SaveChangesAsync(ct);
    }
}

/// <summary>Removes the files that no song has any more, once a day (D57).</summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class AudioSweep
{
    /// <summary>A file is left alone this long: an upload is on disk before its document is.</summary>
    public static readonly TimeSpan Age = TimeSpan.FromDays(1);

    [Inject] private readonly AudioFiles files;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly TimeProvider time;

    /// <summary>How many went.</summary>
    public async Task<int> RunAsync(CancellationToken ct)
    {
        var before = time.GetUtcNow().UtcDateTime - Age;
        var removed = 0;
        foreach (var hash in files.Before(before))
        {
            // A session per file: there may be thousands of them.
            using var session = store.OpenSession();
            var isUsed = (await session.ToListAsync(session.Query<AudioByOwner, Audio_ByOwner>(TimeSpan.FromSeconds(30)).Where(a => a.Hash == hash).Take(1), ct)).Count > 0;
            if (!isUsed && files.Remove(hash, before))
                removed++;
        }
        return removed;
    }
}

public sealed partial class AudioSweepWorker : BackgroundService
{
    [Inject] private readonly AudioSweep sweep;
    [Inject] private readonly AudioFiles files;
    [Inject] private readonly ILogger<AudioSweepWorker> logger;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!files.IsOn)
            return;
        // Not while the app starts.
        for (var wait = TimeSpan.FromMinutes(10); ; wait = TimeSpan.FromDays(1))
        {
            await Task.Delay(wait, stoppingToken);
            try
            {
                if (await sweep.RunAsync(stoppingToken) is > 0 and var removed)
                    logger.LogInformation("{Count} recordings that no song has any more were removed.", removed);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                logger.LogError(error, "The recordings could not be swept; tomorrow again.");
            }
        }
    }
}

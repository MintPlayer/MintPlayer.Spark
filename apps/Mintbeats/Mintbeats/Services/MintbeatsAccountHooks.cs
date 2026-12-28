using Mintbeats.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mintbeats.Services;

/// <summary>
/// Deleting an account deletes its songs with their content, members and invitations, what it published and its page, and its requests for an
/// instrument, and takes it out of other people's songs. Spark runs this before it deletes the account; a throw stops the deletion, and a retry runs it again.
/// </summary>
[Register(typeof(ISparkAccountDeletionHandler), ServiceLifetime.Scoped)]
public sealed partial class MintbeatsAccountDeletionHandler : ISparkAccountDeletionHandler
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly SongEditing editing;
    [Inject] private readonly GalleryService gallery;

    public async Task OnDeletingAccountAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        var userId = account.Id;

        foreach (var song in await MintbeatsAccountData.SongsAsync(store, userId, cancellationToken))
        {
            // The content first: a retry still finds the song whose content is left.
            await contents.DeleteAllOfAsync(song.Id!, cancellationToken);
            using var delete = store.OpenSession();
            delete.Delete(typeof(Song), song.Id!);
            await delete.SaveChangesAsync(cancellationToken);
            editing.SongDeleted(song.Id!);
        }

        // What a song's deletion did not take along, because the song itself was gone already.
        foreach (var publication in await gallery.PublishedByAsync(userId, cancellationToken))
            await contents.DeletePublicationAsync(Publication.KeyOf(publication.Id!), cancellationToken);
        using (var profile = store.OpenSession())
        {
            if (await profile.LoadAsync<GalleryProfile>(GalleryProfile.IdOf(userId), cancellationToken) is { } page)
            {
                profile.Delete(page);
                await profile.SaveChangesAsync(cancellationToken);
            }
        }

        using (var requests = store.OpenSession())
        {
            foreach (var request in await MintbeatsAccountData.InstrumentRequestsAsync(requests, userId, cancellationToken))
                requests.Delete(request);
            await requests.SaveChangesAsync(cancellationToken);
        }

        foreach (var member in await MintbeatsAccountData.MembershipsAsync(store, userId, cancellationToken))
        {
            using var delete = store.OpenSession();
            delete.Delete(typeof(SongMember), member.Id!);
            await delete.SaveChangesAsync(cancellationToken);
            editing.DropUser(member.SongId, userId);
        }
    }
}

/// <summary>The account's songs in "Download my data": what each is, not its content.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MintbeatsSongsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "songs";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
        => (await MintbeatsAccountData.SongsAsync(store, account.Id, cancellationToken))
            .Select(s => new
            {
                title = s.Title,
                composer = s.Composer,
                arranger = s.Arranger,
                description = s.Description,
                originSource = s.OriginSource,
                originUrl = s.OriginUrl,
                originLicence = s.OriginLicence,
                originDate = s.OriginDate,
                originDeclaration = s.OriginDeclaration,
                bars = s.Bars,
                tracks = s.TrackCount,
                contentBytes = s.ContentBytes,
                createdAt = s.CreatedAt,
                modifiedAt = s.ModifiedAt,
                link = "/songs/" + SongKeys.KeyOf(s.Id!),
            })
            .ToList();
}

/// <summary>The account's page in the gallery and what it published.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MintbeatsGalleryPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly GalleryService gallery;

    public string Name => "gallery";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        var profile = await session.LoadAsync<GalleryProfile>(GalleryProfile.IdOf(account.Id), cancellationToken);
        return new
        {
            name = profile?.Name,
            about = profile?.About,
            songs = (await gallery.PublishedByAsync(account.Id, cancellationToken)).Select(p => new
            {
                title = p.Title,
                composer = p.Composer,
                arranger = p.Arranger,
                description = p.Description,
                genre = p.Genre.ToString(),
                licence = p.Licence.ToString(),
                allowRemix = p.AllowRemix,
                origin = p.Origin.ToString(),
                originSource = p.OriginSource,
                originUrl = p.OriginUrl,
                firstPublishedAt = p.PostedAt,
                publishedAt = p.PublishedAt,
                declaredAt = p.DeclaredAt,
                removedAt = p.RemovedAt,
                link = "/gallery/" + Publication.KeyOf(p.Id!),
            }).ToList(),
        };
    }
}

/// <summary>The recordings in the account's songs, and what was declared about each. The sound itself is in the song's WAV export.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MintbeatsRecordingsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "recordings";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        var ownerId = account.Id;
        return (await session.ToListAsync(session.Query<SongAudio>(TimeSpan.FromSeconds(10)).Where(a => a.OwnerId == ownerId), cancellationToken))
            .Select(a => new
            {
                name = a.Name,
                seconds = a.Seconds,
                bytes = a.Bytes,
                rights = a.Rights.ToString(),
                isFromFile = a.IsFromFile,
                declaredAtUtc = a.DeclaredAtUtc,
                declaredByMe = a.DeclaredBy == ownerId,
                song = "/songs/" + SongKeys.KeyOf(a.SongId),
            })
            .ToList();
    }
}

/// <summary>The instruments the account asked for.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MintbeatsInstrumentRequestsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "instrumentRequests";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        return (await MintbeatsAccountData.InstrumentRequestsAsync(session, account.Id, cancellationToken))
            .Select(r => new
            {
                name = r.Name,
                description = r.Description,
                link = r.Link,
                status = r.Status.ToString(),
                answer = r.Answer,
                postedAt = r.PostedAt,
            })
            .ToList();
    }
}

/// <summary>The songs of others the account is a member of.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MintbeatsMembershipsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "songMemberships";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
        => (await MintbeatsAccountData.MembershipsAsync(store, account.Id, cancellationToken))
            .Select(m => new
            {
                role = m.Role.ToString(),
                addedAtUtc = m.AddedAtUtc,
                link = "/songs/" + SongKeys.KeyOf(m.SongId),
            })
            .ToList();
}

internal static class MintbeatsAccountData
{
    public static async Task<List<Song>> SongsAsync(ISparkStore store, string userId, CancellationToken ct)
    {
        using var session = store.OpenSession();
        return await session.ToListAsync(session.Query<Song>(TimeSpan.FromSeconds(10)).Where(s => s.CreatedBy == userId), ct);
    }

    public static async Task<List<InstrumentRequest>> InstrumentRequestsAsync(ISparkSession session, string userId, CancellationToken ct)
        => await session.ToListAsync(session.Query<InstrumentRequest>(TimeSpan.FromSeconds(10)).Where(r => r.AuthorId == userId), ct);

    public static async Task<List<SongMember>> MembershipsAsync(ISparkStore store, string userId, CancellationToken ct)
    {
        const int pageSize = 1024;
        using var session = store.OpenSession();
        var all = new List<SongMember>();
        for (var start = 0; ; start += pageSize)
        {
            var page = await session.LoadStartingWithAsync<SongMember>(SongMember.PrefixOf(userId), start, pageSize, cancellationToken: ct);
            all.AddRange(page);
            if (page.Count < pageSize)
                return all;
        }
    }
}

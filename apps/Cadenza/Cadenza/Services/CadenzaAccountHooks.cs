using Cadenza.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;

namespace Cadenza.Services;

/// <summary>
/// Deleting an account deletes its songs with their content, members and invitations, and takes it out of other people's
/// songs. Spark runs this before it deletes the account; a throw stops the deletion, and a retry runs it again.
/// </summary>
[Register(typeof(ISparkAccountDeletionHandler), ServiceLifetime.Scoped)]
public sealed partial class CadenzaAccountDeletionHandler : ISparkAccountDeletionHandler
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly ISongEditing editing;

    public async Task OnDeletingAccountAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        var userId = account.Id;

        foreach (var song in await CadenzaAccountData.SongsAsync(store, userId, cancellationToken))
        {
            // The content first: a retry still finds the song whose content is left.
            await contents.DeleteAllOfAsync(song.Id!, cancellationToken);
            using var delete = store.OpenSession();
            delete.Delete(typeof(Song), song.Id!);
            await delete.SaveChangesAsync(cancellationToken);
            await editing.SongDeletedAsync(song.Id!, cancellationToken);
        }

        foreach (var member in await CadenzaAccountData.MembershipsAsync(store, userId, cancellationToken))
        {
            using var delete = store.OpenSession();
            delete.Delete(typeof(SongMember), member.Id!);
            await delete.SaveChangesAsync(cancellationToken);
            await editing.MemberRemovedAsync(member.SongId, userId, cancellationToken);
        }
    }
}

/// <summary>The account's songs in "Download my data": what each is, not its content.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class CadenzaSongsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "songs";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
        => (await CadenzaAccountData.SongsAsync(store, account.Id, cancellationToken))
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

/// <summary>The songs of others the account is a member of.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class CadenzaMembershipsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "songMemberships";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
        => (await CadenzaAccountData.MembershipsAsync(store, account.Id, cancellationToken))
            .Select(m => new
            {
                role = m.Role.ToString(),
                addedAtUtc = m.AddedAtUtc,
                link = "/songs/" + SongKeys.KeyOf(m.SongId),
            })
            .ToList();
}

internal static class CadenzaAccountData
{
    public static async Task<List<Song>> SongsAsync(ISparkStore store, string userId, CancellationToken ct)
    {
        using var session = store.OpenSession();
        return await session.ToListAsync(session.Query<Song>(TimeSpan.FromSeconds(10)).Where(s => s.CreatedBy == userId), ct);
    }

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

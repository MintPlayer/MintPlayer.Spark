using Mintbeats.Entities;
using Mintbeats.Indexes;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mintbeats.Services;

/// <summary>What an account may hold: its number of songs, and their content with the named versions and what is published.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongOwnerQuotas
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MintbeatsQuotas> quotas;

    public MintbeatsQuotas Limits => quotas.Value;

    private async Task<List<Song>> OwnedAsync(string userId, CancellationToken ct)
        => await session.ToListAsync(session.Query<Song>(TimeSpan.FromSeconds(5)).Where(s => s.CreatedBy == userId), ct);

    /// <summary>What the account's fixed copies take: named versions, and the songs in the gallery.</summary>
    private async Task<long> KeptAsync(string userId, CancellationToken ct)
        => (await session.ToListAsync(session.Query<KeptByOwner, Kept_ByOwner>(TimeSpan.FromSeconds(5)).Where(k => k.OwnerId == userId), ct)).Sum(k => k.Bytes);

    /// <summary>Whether <paramref name="userId"/> has room for a fixed copy that takes <paramref name="more"/> bytes than it did.</summary>
    public async Task<SongRefusal?> KeepAsync(string userId, long more, CancellationToken ct)
    {
        if (more <= 0)
            return null;
        var used = (await OwnedAsync(userId, ct)).Sum(s => s.ContentBytes) + await KeptAsync(userId, ct);
        return used + more > Limits.MaxStorageBytes ? SongRefusal.Quota("storageFull", Limits.MaxStorageBytes) : null;
    }

    /// <summary>Whether <paramref name="userId"/> may own one more song of <paramref name="bytes"/> content.</summary>
    public async Task<SongRefusal?> NewSongAsync(string userId, long bytes, CancellationToken ct)
    {
        var owned = await OwnedAsync(userId, ct);
        if (owned.Count >= Limits.MaxSongs)
            return SongRefusal.Quota("tooManySongs", Limits.MaxSongs);
        return owned.Sum(s => s.ContentBytes) + await KeptAsync(userId, ct) + bytes > Limits.MaxStorageBytes
            ? SongRefusal.Quota("storageFull", Limits.MaxStorageBytes)
            : null;
    }

    /// <summary>Whether the owner of <paramref name="song"/> has room for it to take <paramref name="bytes"/>.</summary>
    public async Task<SongRefusal?> GrowthAsync(Song song, long bytes, CancellationToken ct)
    {
        if (bytes <= song.ContentBytes || song.CreatedBy is not { } owner)
            return null;
        if (bytes > Limits.MaxSongBytes)
            return SongRefusal.Quota("songTooLarge", Limits.MaxSongBytes);

        var others = (await OwnedAsync(owner, ct))
            .Where(s => !string.Equals(s.Id, song.Id, StringComparison.OrdinalIgnoreCase))
            .Sum(s => s.ContentBytes) + await KeptAsync(owner, ct);
        return others + bytes > Limits.MaxStorageBytes ? SongRefusal.Quota("storageFull", Limits.MaxStorageBytes) : null;
    }
}

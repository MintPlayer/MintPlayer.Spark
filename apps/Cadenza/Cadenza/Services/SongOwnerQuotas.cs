using Cadenza.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Cadenza.Services;

/// <summary>What an account may hold: its number of songs and their content together.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongOwnerQuotas
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<CadenzaQuotas> quotas;

    public CadenzaQuotas Limits => quotas.Value;

    private async Task<List<Song>> OwnedAsync(string userId, CancellationToken ct)
        => await session.ToListAsync(session.Query<Song>(TimeSpan.FromSeconds(5)).Where(s => s.CreatedBy == userId), ct);

    /// <summary>Whether <paramref name="userId"/> may own one more song of <paramref name="bytes"/> content.</summary>
    public async Task<SongRefusal?> NewSongAsync(string userId, long bytes, CancellationToken ct)
    {
        var owned = await OwnedAsync(userId, ct);
        if (owned.Count >= Limits.MaxSongs)
            return SongRefusal.Quota("tooManySongs", Limits.MaxSongs);
        return owned.Sum(s => s.ContentBytes) + bytes > Limits.MaxStorageBytes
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
            .Sum(s => s.ContentBytes);
        return others + bytes > Limits.MaxStorageBytes ? SongRefusal.Quota("storageFull", Limits.MaxStorageBytes) : null;
    }
}

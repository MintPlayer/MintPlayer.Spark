using System.Collections.Concurrent;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Services;

/// <summary>A tab's hold on a drawing's lease, or the other holder's expiry when it is refused.</summary>
public sealed record LeaseState(bool Held, DateTimeOffset Expires);

/// <summary>
/// The editing lease per drawing (docs/mercator_PRD.md D4, §5.36): one tab edits a drawing at a time. The holder is the
/// tab's <c>origin</c> id, which its saves carry too; it renews the lease every <see cref="Renewal"/> and loses it
/// <see cref="Duration"/> after the last renewal, or when it lets it go. In memory, beside the live channel
/// (<see cref="DrawingChannels"/>): Mercator runs as one instance.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class DrawingLeases
{
    [Inject] private readonly TimeProvider time;

    public static readonly TimeSpan Duration = TimeSpan.FromMinutes(2);
    public static readonly TimeSpan Renewal = TimeSpan.FromSeconds(30);

    private sealed record Lease(string Holder, DateTimeOffset Expires);

    private readonly ConcurrentDictionary<string, Lease> leases = new();
    private long nextSweep;

    /// <summary>
    /// Takes or renews the lease for <paramref name="holder"/>: it gets it when it holds it already or the lease is free or
    /// expired. Otherwise the state says it is held, and until when.
    /// </summary>
    public LeaseState Take(string key, string holder)
    {
        var now = time.GetUtcNow();
        Sweep(now);
        var mine = new Lease(holder, now + Duration);
        var lease = leases.AddOrUpdate(key, mine, (_, current) => current.Holder == holder || current.Expires <= now ? mine : current);
        return new LeaseState(lease.Holder == holder, lease.Expires);
    }

    /// <summary>Lets the lease go, if <paramref name="holder"/> holds it. Whether it did.</summary>
    public bool Release(string key, string holder)
        => leases.TryGetValue(key, out var lease) && lease.Holder == holder && leases.TryRemove(new KeyValuePair<string, Lease>(key, lease));

    /// <summary>Whether a tab other than <paramref name="holder"/> holds the lease now; a tab without a name is never the holder.</summary>
    public bool HeldByAnother(string key, string? holder)
        => leases.TryGetValue(key, out var lease) && lease.Expires > time.GetUtcNow() && lease.Holder != holder;

    /// <summary>When the current lease expires, if one is held.</summary>
    public DateTimeOffset? Expiry(string key)
        => leases.TryGetValue(key, out var lease) && lease.Expires > time.GetUtcNow() ? lease.Expires : null;

    /// <summary>Drops the expired leases of tabs that went away without letting go, at most once a lease's duration.</summary>
    private void Sweep(DateTimeOffset now)
    {
        var ticks = now.UtcTicks;
        var due = Interlocked.Read(ref nextSweep);
        if (ticks < due || Interlocked.CompareExchange(ref nextSweep, ticks + Duration.Ticks, due) != due) return;
        foreach (var entry in leases)
        {
            if (entry.Value.Expires <= now) leases.TryRemove(entry);
        }
    }
}

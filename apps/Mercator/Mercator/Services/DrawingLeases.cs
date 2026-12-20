using System.Text.RegularExpressions;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Services;

/// <summary>A part that another tab holds, and when its lease expires.</summary>
public sealed record PartElsewhere(string Part, DateTimeOffset Expires);

/// <summary>The handles a tab gives its new records: from <see cref="From"/>, below <see cref="End"/> when another tab's range begins there.</summary>
public sealed record HandleRange(long From, long? End);

/// <summary>
/// What a tab holds of the parts it asked for and what another tab holds, until when its own last, its handles, and the parts it
/// did not hold before (<see cref="Gained"/>).
/// </summary>
public sealed record LeaseState(
    IReadOnlyList<string> Held,
    IReadOnlyList<PartElsewhere> Elsewhere,
    DateTimeOffset Expires,
    HandleRange Handles,
    IReadOnlyList<string> Gained);

/// <summary>
/// The editing leases per drawing (docs/mercator_PRD.md D4, §5.36), one per part of it (docs/mercator_multi_board_PRD.md D40,
/// §8.2): one tab edits a part at a time. What a part is, only the editor knows: <see cref="Whole"/> is the whole drawing, and a
/// design has one for its schematic and one per board. The whole and any other part exclude each other. The holder is the tab's
/// <c>origin</c> id, which its saves carry too; it renews its leases every <see cref="Renewal"/> and loses them
/// <see cref="Duration"/> after the last renewal, or when it lets them go. In memory, beside the live channel
/// (<see cref="DrawingChannels"/>): Mercator runs as one instance.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class DrawingLeases
{
    [Inject] private readonly TimeProvider time;

    public static readonly TimeSpan Duration = TimeSpan.FromMinutes(2);
    public static readonly TimeSpan Renewal = TimeSpan.FromSeconds(30);

    /// <summary>The part that is the whole drawing.</summary>
    public const string Whole = "";

    /// <summary>The most parts one call names: more than a design has boards.</summary>
    public const int MaxParts = 256;

    /// <summary>
    /// The handles a tab keeps for itself when another one comes beside it: more than it can give out before its next renewal
    /// tells it where they end.
    /// </summary>
    public const long Room = 1 << 22;

    /// <summary>The most deleted parts that are remembered per drawing: without them a tab gets a lease that nobody needs.</summary>
    private const int MaxGone = 4096;

    /// <summary>A part's name: the editor's own, short.</summary>
    [GeneratedRegex("^[a-z0-9]{0,16}$")]
    public static partial Regex PartName();

    private sealed record Lease(string Holder, DateTimeOffset Expires);

    /// <summary>A tab that has the drawing open: its next handle when it last called, and where its range ends.</summary>
    private sealed record Tab(long Next, long? End, DateTimeOffset Expires);

    private sealed class Open
    {
        public Dictionary<string, Lease> Parts { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, Tab> Tabs { get; } = new(StringComparer.Ordinal);
        /// <summary>Parts that a save deleted: nobody gets them, until a save makes them again.</summary>
        public HashSet<string> Gone { get; } = new(StringComparer.Ordinal);

        public void Expire(DateTimeOffset now)
        {
            foreach (var (part, _) in Parts.Where(entry => entry.Value.Expires <= now).ToList()) Parts.Remove(part);
            foreach (var (origin, _) in Tabs.Where(entry => entry.Value.Expires <= now).ToList()) Tabs.Remove(origin);
        }

        /// <summary>The live lease that keeps <paramref name="part"/> from <paramref name="holder"/>; null when nothing does.</summary>
        public Lease? Against(string part, string? holder)
            => Parts.Where(entry => (entry.Key == part || entry.Key == Whole || part == Whole) && entry.Value.Holder != holder).Select(entry => entry.Value).FirstOrDefault();
    }

    // One lock for all: a tab calls every half minute, and a save asks once.
    private readonly Lock gate = new();
    private readonly Dictionary<string, Open> drawings = new(StringComparer.Ordinal);
    private DateTimeOffset nextSweep;

    /// <summary>
    /// Takes or renews the leases of <paramref name="parts"/> for <paramref name="holder"/>: it gets each that is free, expired or
    /// its own already. One that a save deleted is in neither list of the answer. <paramref name="next"/> is the next handle the tab would give, <paramref name="end"/> where its range ends,
    /// as it knows them: after a restart of the server that is all there is. <paramref name="seed"/> is the drawing's own seed, above
    /// every handle that any tab has saved.
    /// </summary>
    public LeaseState Take(string key, string holder, IReadOnlyCollection<string>? parts = null, long next = 0, long? end = null, long seed = 0)
    {
        lock (gate)
        {
            var now = time.GetUtcNow();
            Sweep(now);
            if (!drawings.TryGetValue(key, out var open)) drawings[key] = open = new Open();
            open.Expire(now);
            var expires = now + Duration;
            List<string> held = [], gained = [];
            List<PartElsewhere> elsewhere = [];
            foreach (var part in (parts ?? [Whole]).Distinct(StringComparer.Ordinal))
            {
                if (open.Gone.Contains(part)) continue;
                if (open.Against(part, holder) is { } other)
                {
                    elsewhere.Add(new PartElsewhere(part, other.Expires));
                    continue;
                }
                if (!open.Parts.ContainsKey(part)) gained.Add(part);
                open.Parts[part] = new Lease(holder, expires);
                held.Add(part);
            }
            return new LeaseState(held, elsewhere, expires, RangeOf(open, holder, next, end, seed, expires), gained);
        }
    }

    /// <summary>
    /// The tab's handles (§8.2). The only tab goes on from the drawing's seed, without an end. One that comes beside it starts
    /// <see cref="Room"/> further, where the other's then end; so there is always one range without an end, the last one. A tab
    /// that has nearly used up its range gets another at the end.
    /// </summary>
    private static HandleRange RangeOf(Open open, string holder, long next, long? end, long seed, DateTimeOffset expires)
    {
        if (open.Tabs.TryGetValue(holder, out var known))
        {
            next = Math.Max(next, known.Next);
            end = known.End;
        }
        var others = open.Tabs.Where(entry => entry.Key != holder).ToList();
        var isNew = known is null && end is null && others.Count > 0;
        if (isNew || end - next < Room / 4)
        {
            foreach (var (origin, tab) in others.Where(entry => entry.Value.End is null))
                open.Tabs[origin] = tab with { End = tab.Next + Room };
            next = open.Tabs.Where(entry => entry.Key != holder).Select(entry => entry.Value.End!.Value).Append(end ?? next).Append(seed).Max();
            end = null;
        }
        open.Tabs[holder] = new Tab(next, end, expires);
        return new HandleRange(next, end);
    }

    /// <summary>
    /// Lets the parts go that <paramref name="holder"/> holds of <paramref name="parts"/>, or everything it holds and its place
    /// among the tabs when there are none. Which ones it held.
    /// </summary>
    public IReadOnlyList<string> Release(string key, string holder, IReadOnlyCollection<string>? parts = null)
    {
        lock (gate)
        {
            if (!drawings.TryGetValue(key, out var open)) return [];
            open.Expire(time.GetUtcNow());
            var mine = open.Parts.Where(entry => entry.Value.Holder == holder && (parts is null || parts.Contains(entry.Key))).Select(entry => entry.Key).ToList();
            foreach (var part in mine) open.Parts.Remove(part);
            if (parts is null) open.Tabs.Remove(holder);
            return mine;
        }
    }

    /// <summary>
    /// Whether a tab other than <paramref name="holder"/> holds one of these parts now, or any part at all when there are none; a
    /// tab without a name is never the holder.
    /// </summary>
    public bool HeldByAnother(string key, string? holder, IReadOnlyCollection<string>? parts = null)
    {
        lock (gate)
        {
            if (!drawings.TryGetValue(key, out var open)) return false;
            open.Expire(time.GetUtcNow());
            return (parts ?? [Whole]).Any(part => open.Against(part, holder) is not null);
        }
    }

    /// <summary>
    /// A save is about to change <paramref name="parts"/>: null when another tab holds one of them. Those that are free are
    /// <paramref name="holder"/>'s from now on, and are the answer: a board that the save makes is its maker's before any other tab hears
    /// of it. When the save does not go through they are released again.
    /// </summary>
    public IReadOnlyList<string>? ClaimForSave(string key, string? holder, IReadOnlyCollection<string>? parts = null)
    {
        lock (gate)
        {
            if (!drawings.TryGetValue(key, out var open)) return [];
            var now = time.GetUtcNow();
            open.Expire(now);
            if ((parts ?? [Whole]).Any(part => open.Against(part, holder) is not null)) return null;
            // A tab that let everything go is closing: nobody would let go what its last save got it.
            if (parts is null || holder is null || !open.Tabs.ContainsKey(holder) || open.Parts.ContainsKey(Whole)) return [];
            var gained = parts.Distinct(StringComparer.Ordinal).Where(part => !open.Parts.ContainsKey(part)).ToList();
            foreach (var part in gained) open.Parts[part] = new Lease(holder, now + Duration);
            return gained;
        }
    }

    /// <summary>
    /// The save is through. The parts in <paramref name="gone"/> are no more, and neither are their leases: a tab that still sees one
    /// can't take it, so an undo of the deletion finds it free.
    /// </summary>
    public void Saved(string key, IReadOnlyCollection<string>? parts, IReadOnlyCollection<string>? gone)
    {
        lock (gate)
        {
            if (!drawings.TryGetValue(key, out var open)) return;
            open.Gone.ExceptWith(parts ?? []);
            if (open.Gone.Count > MaxGone) open.Gone.Clear();
            foreach (var part in gone ?? [])
            {
                open.Parts.Remove(part);
                open.Gone.Add(part);
            }
        }
    }

    /// <summary>The drawing got other content: a part that was deleted may be in it.</summary>
    public void Replaced(string key)
    {
        lock (gate)
        {
            if (drawings.TryGetValue(key, out var open)) open.Gone.Clear();
        }
    }

    /// <summary>Drops the drawings whose tabs all went away without letting go, at most once a lease's duration.</summary>
    private void Sweep(DateTimeOffset now)
    {
        if (now < nextSweep) return;
        nextSweep = now + Duration;
        foreach (var (key, open) in drawings.ToList())
        {
            open.Expire(now);
            if (open.Parts.Count + open.Tabs.Count == 0) drawings.Remove(key);
        }
    }
}

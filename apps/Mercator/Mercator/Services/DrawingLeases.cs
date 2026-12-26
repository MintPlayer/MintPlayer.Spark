using System.Text.RegularExpressions;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.EditorHosting;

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
/// (<see cref="DrawingChannels"/>): Mercator runs as one instance. The leases themselves are the shared <see cref="EditorLeases{TTab}"/>; what is
/// Mercator's own is each tab's range of handles. A drawing has one user, so a tab's name is enough here.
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

    /// <summary>A part's name: the editor's own, short.</summary>
    [GeneratedRegex("^[a-z0-9]{0,16}$")]
    public static partial Regex PartName();

    /// <summary>A tab that has the drawing open: its next handle when it last called, and where its range ends.</summary>
    private sealed class HandleTab
    {
        public long Next { get; init; }
        public long? End { get; set; }
    }

    private EditorLeases<HandleTab>? store;

    // Made on first use: a field initializer runs before the injected clock is set.
    private EditorLeases<HandleTab> Store => LazyInitializer.EnsureInitialized(
        ref store,
        () => new EditorLeases<HandleTab>(time) { Options = new() { Duration = Duration, Whole = Whole } });

    private static EditorHolder Holder(string? origin) => new(origin, UserId: null);

    /// <summary>
    /// Takes or renews the leases of <paramref name="parts"/> for <paramref name="holder"/>: it gets each that is free, expired or
    /// its own already. One that a save deleted is in neither list of the answer. <paramref name="next"/> is the next handle the tab would give, <paramref name="end"/> where its range ends,
    /// as it knows them: after a restart of the server that is all there is. <paramref name="seed"/> is the drawing's own seed, above
    /// every handle that any tab has saved.
    /// </summary>
    public LeaseState Take(string key, string holder, IReadOnlyCollection<string>? parts = null, long next = 0, long? end = null, long seed = 0)
    {
        HandleRange handles = null!;
        var state = Store.Take(key, Holder(holder), parts, (known, others) =>
        {
            var tab = RangeOf(known, others, next, end, seed);
            handles = new HandleRange(tab.Next, tab.End);
            return tab;
        });
        return new LeaseState(state.Held, [.. state.Elsewhere.Select(other => new PartElsewhere(other.Part, other.Expires))], state.Expires, handles, state.Gained);
    }

    /// <summary>
    /// The tab's handles (§8.2). The only tab goes on from the drawing's seed, without an end. One that comes beside it starts
    /// <see cref="Room"/> further, where the other's then end; so there is always one range without an end, the last one. A tab
    /// that has nearly used up its range gets another at the end.
    /// </summary>
    private static HandleTab RangeOf(HandleTab? known, IReadOnlyList<HandleTab> others, long next, long? end, long seed)
    {
        if (known is not null)
        {
            next = Math.Max(next, known.Next);
            end = known.End;
        }
        var isNew = known is null && end is null && others.Count > 0;
        if (isNew || end - next < Room / 4)
        {
            foreach (var tab in others.Where(tab => tab.End is null)) tab.End = tab.Next + Room;
            next = others.Select(tab => tab.End!.Value).Append(end ?? next).Append(seed).Max();
            end = null;
        }
        return new HandleTab { Next = next, End = end };
    }

    /// <summary>
    /// Lets the parts go that <paramref name="holder"/> holds of <paramref name="parts"/>, or everything it holds and its place
    /// among the tabs when there are none. Which ones it held.
    /// </summary>
    public IReadOnlyList<string> Release(string key, string holder, IReadOnlyCollection<string>? parts = null)
        => Store.Release(key, Holder(holder), parts);

    /// <summary>
    /// Whether a tab other than <paramref name="holder"/> holds one of these parts now, or any part at all when there are none; a
    /// tab without a name is never the holder.
    /// </summary>
    public bool HeldByAnother(string key, string? holder, IReadOnlyCollection<string>? parts = null)
        => Store.HeldByAnother(key, Holder(holder), parts);

    /// <summary>
    /// A save is about to change <paramref name="parts"/>: null when another tab holds one of them. Those that are free are
    /// <paramref name="holder"/>'s from now on, and are the answer: a board that the save makes is its maker's before any other tab hears
    /// of it. When the save does not go through they are released again.
    /// </summary>
    public IReadOnlyList<string>? ClaimForSave(string key, string? holder, IReadOnlyCollection<string>? parts = null)
        => Store.ClaimForSave(key, Holder(holder), parts);

    /// <summary>
    /// The save is through. The parts in <paramref name="gone"/> are no more, and neither are their leases: a tab that still sees one
    /// can't take it, so an undo of the deletion finds it free.
    /// </summary>
    public void Saved(string key, IReadOnlyCollection<string>? parts, IReadOnlyCollection<string>? gone)
        => Store.Saved(key, parts, gone);

    /// <summary>The drawing got other content: a part that was deleted may be in it.</summary>
    public void Replaced(string key) => Store.Replaced(key);
}

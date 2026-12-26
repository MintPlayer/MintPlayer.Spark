using MintPlayer.SourceGenerators.Attributes;

namespace MintPlayer.Spark.EditorHosting;

/// <summary>
/// The editing leases of documents, one per part: one tab of one user edits a part at a time. What a part is, only the application knows. A holder
/// renews its leases by taking them again, and loses them <see cref="EditorLeaseOptions.Duration"/> after the last time, or when it lets them go.
/// In memory: for an application that runs as one instance. The application checks who may call each member; this only keeps who holds what.
/// </summary>
/// <typeparam name="TTab">What the application keeps per tab that has the document open, changed only under this class's lock.</typeparam>
public sealed partial class EditorLeases<TTab> where TTab : class
{
    [Inject] private readonly TimeProvider time;

    public EditorLeaseOptions Options { get; init; } = new();

    private sealed record Lease(EditorHolder Holder, DateTimeOffset Expires, string? Name);

    private sealed record Tab(TTab? Data, DateTimeOffset Expires);

    private sealed class Open
    {
        public Dictionary<string, Lease> Parts { get; } = new(StringComparer.Ordinal);
        public Dictionary<EditorHolder, Tab> Tabs { get; } = [];
        /// <summary>Parts that are kept for somebody for a moment.</summary>
        public Dictionary<string, Lease> Reserved { get; } = new(StringComparer.Ordinal);
        /// <summary>Who was refused a part under a tab's name, so that a release for that tab is kept for that user.</summary>
        public Dictionary<(string Part, string Tab), Lease> Asked { get; } = [];
        /// <summary>Parts that a save deleted: nobody gets them, until a save makes them again.</summary>
        public HashSet<string> Gone { get; } = new(StringComparer.Ordinal);

        public bool IsIdle => Parts.Count + Tabs.Count + Reserved.Count == 0;

        public void Expire(DateTimeOffset now)
        {
            foreach (var (part, _) in Parts.Where(entry => entry.Value.Expires <= now).ToList()) Parts.Remove(part);
            foreach (var (holder, _) in Tabs.Where(entry => entry.Value.Expires <= now).ToList()) Tabs.Remove(holder);
            foreach (var (part, _) in Reserved.Where(entry => entry.Value.Expires <= now).ToList()) Reserved.Remove(part);
            foreach (var (key, _) in Asked.Where(entry => entry.Value.Expires <= now).ToList()) Asked.Remove(key);
        }

        /// <summary>The lease or reservation that keeps <paramref name="part"/> from <paramref name="holder"/>; null when nothing does.</summary>
        public Lease? Against(string part, EditorHolder? holder, string whole)
            => Parts.Concat(Reserved)
                .Where(entry => (entry.Key == part || entry.Key == whole || part == whole) && entry.Value.Holder != holder)
                .Select(entry => entry.Value)
                .FirstOrDefault();
    }

    // One lock for all: a tab calls every half minute, and a save asks once.
    private readonly Lock gate = new();
    private readonly Dictionary<string, Open> documents = new(StringComparer.Ordinal);
    private DateTimeOffset nextSweep;

    /// <summary>
    /// Takes or renews the leases of <paramref name="parts"/> (the whole when null) for <paramref name="holder"/>: it gets each that is free, expired
    /// or its own already. One that a save deleted is in neither list of the answer.
    /// </summary>
    /// <param name="tab">
    /// Makes what the application keeps of this tab: it gets what was kept of it before, null when it is new, and what is kept of the others.
    /// It runs under the lock, after the parts are dealt with.
    /// </param>
    /// <param name="name">The holder's display name, told to whoever is refused. Null tells no name.</param>
    /// <param name="force">Takes the parts also from whoever holds them. Only for a caller who has that right.</param>
    public EditorLeaseState Take(
        string key,
        EditorHolder holder,
        IReadOnlyCollection<string>? parts = null,
        Func<TTab?, IReadOnlyList<TTab>, TTab>? tab = null,
        string? name = null,
        bool force = false)
    {
        ArgumentNullException.ThrowIfNull(holder.Tab);
        lock (gate)
        {
            var now = time.GetUtcNow();
            Sweep(now);
            if (!documents.TryGetValue(key, out var open)) documents[key] = open = new Open();
            open.Expire(now);
            var expires = now + Options.Duration;
            List<string> held = [], gained = [];
            List<EditorPartElsewhere> elsewhere = [];
            foreach (var part in (parts ?? [Options.Whole]).Distinct(StringComparer.Ordinal))
            {
                if (open.Gone.Contains(part)) continue;
                if (force) Clear(open, part, holder);
                if (open.Against(part, holder, Options.Whole) is { } other)
                {
                    elsewhere.Add(new EditorPartElsewhere(part, other.Expires, other.Name));
                    if (Options.Reservation > TimeSpan.Zero) open.Asked.TryAdd((part, holder.Tab), new Lease(holder, expires, name));
                    continue;
                }
                if (!open.Parts.ContainsKey(part)) gained.Add(part);
                open.Parts[part] = new Lease(holder, expires, name);
                open.Reserved.Remove(part);
                open.Asked.Remove((part, holder.Tab));
                held.Add(part);
            }
            var known = open.Tabs.GetValueOrDefault(holder);
            var others = open.Tabs.Where(entry => entry.Key != holder && entry.Value.Data is not null).Select(entry => entry.Value.Data!).ToList();
            open.Tabs[holder] = new Tab(tab?.Invoke(known?.Data, others) ?? known?.Data, expires);
            return new EditorLeaseState(held, elsewhere, expires, gained);
        }
    }

    private void Clear(Open open, string part, EditorHolder holder)
    {
        bool InTheWay(KeyValuePair<string, Lease> entry) => (entry.Key == part || entry.Key == Options.Whole || part == Options.Whole) && entry.Value.Holder != holder;
        foreach (var (other, _) in open.Parts.Where(InTheWay).ToList()) open.Parts.Remove(other);
        foreach (var (other, _) in open.Reserved.Where(InTheWay).ToList()) open.Reserved.Remove(other);
    }

    /// <summary>
    /// Lets the parts go that <paramref name="holder"/> holds of <paramref name="parts"/>, or everything it holds and its place among the tabs when
    /// there are none. Which ones it held. With a <paramref name="recipient"/>, the name of the tab they are for, they are kept for it for
    /// <see cref="EditorLeaseOptions.Reservation"/>.
    /// </summary>
    public IReadOnlyList<string> Release(string key, EditorHolder holder, IReadOnlyCollection<string>? parts = null, string? recipient = null)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return [];
            var now = time.GetUtcNow();
            open.Expire(now);
            var mine = open.Parts.Where(entry => entry.Value.Holder == holder && (parts is null || parts.Contains(entry.Key))).Select(entry => entry.Key).ToList();
            foreach (var part in mine)
            {
                open.Parts.Remove(part);
                if (recipient is not null && Options.Reservation > TimeSpan.Zero) Reserve(open, part, holder, recipient, now + Options.Reservation);
            }
            if (parts is null) open.Tabs.Remove(holder);
            return mine;
        }
    }

    private static void Reserve(Open open, string part, EditorHolder from, string recipient, DateTimeOffset until)
    {
        // The user is the one who asked under that name. Without users the name is all there is; with them, a name nobody asked under keeps nothing.
        if (open.Asked.TryGetValue((part, recipient), out var asked)) open.Reserved[part] = asked with { Expires = until };
        else if (from.UserId is null) open.Reserved[part] = new Lease(new EditorHolder(recipient, null), until, null);
    }

    /// <summary>
    /// Whether somebody other than <paramref name="holder"/> holds one of these parts now, or any part at all when there are none; null, or a tab
    /// without a name, is never the holder.
    /// </summary>
    public bool HeldByAnother(string key, EditorHolder? holder, IReadOnlyCollection<string>? parts = null)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return false;
            open.Expire(time.GetUtcNow());
            return (parts ?? [Options.Whole]).Any(part => open.Against(part, holder, Options.Whole) is not null);
        }
    }

    /// <summary>The parts that tabs other than <paramref name="holder"/> hold now: who is where.</summary>
    public IReadOnlyList<EditorPartElsewhere> Elsewhere(string key, EditorHolder? holder)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return [];
            open.Expire(time.GetUtcNow());
            return [.. open.Parts.Where(entry => entry.Value.Holder != holder).Select(entry => new EditorPartElsewhere(entry.Key, entry.Value.Expires, entry.Value.Name))];
        }
    }

    /// <summary>
    /// A save is about to change <paramref name="parts"/>: null when somebody else holds one of them. Those that are free are
    /// <paramref name="holder"/>'s from now on, and are the answer: a part that the save makes is its maker's before anybody else hears of it. When
    /// the save does not go through they are released again.
    /// </summary>
    public IReadOnlyList<string>? ClaimForSave(string key, EditorHolder holder, IReadOnlyCollection<string>? parts = null, string? name = null)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return [];
            var now = time.GetUtcNow();
            open.Expire(now);
            if ((parts ?? [Options.Whole]).Any(part => open.Against(part, holder, Options.Whole) is not null)) return null;
            // A tab that let everything go is closing: nobody would let go what its last save got it.
            if (parts is null || holder.Tab is null || !open.Tabs.ContainsKey(holder) || open.Parts.ContainsKey(Options.Whole)) return [];
            var gained = parts.Distinct(StringComparer.Ordinal).Where(part => !open.Parts.ContainsKey(part)).ToList();
            foreach (var part in gained) open.Parts[part] = new Lease(holder, now + Options.Duration, name);
            return gained;
        }
    }

    /// <summary>
    /// The save is through. The parts in <paramref name="gone"/> are no more, and neither are their leases: a tab that still sees one can't take it,
    /// so an undo of the deletion finds it free.
    /// </summary>
    public void Saved(string key, IReadOnlyCollection<string>? parts, IReadOnlyCollection<string>? gone)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return;
            open.Gone.ExceptWith(parts ?? []);
            if (open.Gone.Count > Options.MaxGone) open.Gone.Clear();
            foreach (var part in gone ?? [])
            {
                open.Parts.Remove(part);
                open.Reserved.Remove(part);
                open.Gone.Add(part);
            }
        }
    }

    /// <summary>The document got other content: a part that was deleted may be in it.</summary>
    public void Replaced(string key)
    {
        lock (gate)
        {
            if (documents.TryGetValue(key, out var open)) open.Gone.Clear();
        }
    }

    /// <summary>Ends all of a user's leases on the document, of every tab: the user may not edit it any more. Which parts became free.</summary>
    public IReadOnlyList<string> DropUser(string key, string userId)
    {
        ArgumentNullException.ThrowIfNull(userId);
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return [];
            open.Expire(time.GetUtcNow());
            var theirs = open.Parts.Where(entry => entry.Value.Holder.UserId == userId).Select(entry => entry.Key).ToList();
            foreach (var part in theirs) open.Parts.Remove(part);
            foreach (var (part, _) in open.Reserved.Where(entry => entry.Value.Holder.UserId == userId).ToList()) open.Reserved.Remove(part);
            foreach (var (asked, _) in open.Asked.Where(entry => entry.Value.Holder.UserId == userId).ToList()) open.Asked.Remove(asked);
            foreach (var (holder, _) in open.Tabs.Where(entry => entry.Key.UserId == userId).ToList()) open.Tabs.Remove(holder);
            return theirs;
        }
    }

    /// <summary>Drops the documents whose tabs all went away without letting go, at most once a lease's duration.</summary>
    private void Sweep(DateTimeOffset now)
    {
        if (now < nextSweep) return;
        nextSweep = now + Options.Duration;
        foreach (var (key, open) in documents.ToList())
        {
            open.Expire(now);
            if (open.IsIdle) documents.Remove(key);
        }
    }
}

using System.Text.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Live;

namespace MintPlayer.Spark.EditorHosting;

/// <summary>How <see cref="EditorNews{TState}"/> keeps saves and requests.</summary>
public sealed class EditorNewsOptions
{
    /// <summary>How long a save is kept, and a part that was asked for is told again.</summary>
    public TimeSpan Kept { get; init; } = TimeSpan.FromMinutes(2);

    /// <summary>
    /// The most bytes of saves kept per document, beside the last one: whoever follows the document still has to fetch that. A large paste goes in
    /// several saves, a second or more apart, and a tab on a slow line is some of them behind.
    /// </summary>
    public int MaxKeptBytes { get; init; } = 16 << 20;

    /// <summary>How long a command waits for a part that it asked another tab for: what it asked is told no longer than this.</summary>
    public TimeSpan CommandWaits { get; init; } = TimeSpan.FromSeconds(10);
}

/// <summary>
/// The news of documents over Spark's live channel (docs/spark_live_channels_PRD.md): whoever follows one hears at once of every save and of the
/// leases of its parts. News says that there is a save, and a tab fetches the save itself (<see cref="SavesAfter"/>), as a large one would hold up
/// everything else on the tab's socket. The last saves are kept for a while, also for a tab whose connection dropped. In memory: for an application
/// that runs as one instance. The application checks who may follow; this only tells.
/// </summary>
/// <typeparam name="TState">What the application says of a document beside its version, when a tab starts following.</typeparam>
public sealed partial class EditorNews<TState> where TState : class
{
    [Inject] private readonly TimeProvider time;

    public EditorNewsOptions Options { get; init; } = new();

    /// <summary>Writes the application's members of the <c>state</c> message.</summary>
    public Action<Utf8JsonWriter, TState?>? WriteState { get; init; }

    /// <summary>A change of the document: a save, or without one other content, for which a tab opens the document again.</summary>
    private sealed record Change(long Version, byte[]? Save, TState? State, DateTimeOffset At);

    /// <summary>A part that a tab asked its holder for, and did not get yet: the holder may be away for a moment.</summary>
    private sealed record Request(string? Origin, string? UserId, string? Name, string Part, string? Purpose, DateTimeOffset Until);

    private sealed record Follower(ISparkLiveChannelWriter Writer, string? UserId);

    private sealed class Open
    {
        private readonly Queue<Change> changes = new();
        private long bytes;

        public List<Follower> Followers { get; } = [];
        public List<Request> Requests { get; } = [];

        public bool IsIdle => Followers.Count + Requests.Count + changes.Count == 0;

        /// <summary>The document as it was last told: what the store answered may be older.</summary>
        public (long Version, TState? State) Since(long version, TState? state)
            => (changes.Select(change => change.Version).Append(version).Max(), changes.LastOrDefault(change => change.State is not null)?.State ?? state);

        public List<Change> After(long version) => [.. changes.Where(change => change.Version > version)];

        public void Keep(Change change, int maxBytes)
        {
            var size = change.Save?.Length ?? 0;
            changes.Enqueue(change);
            bytes += size;
            while (changes.Count > 1 && bytes - size > maxBytes) Drop();
        }

        public void Expire(DateTimeOffset keptSince, DateTimeOffset now)
        {
            while (changes.TryPeek(out var oldest) && oldest.At <= keptSince) Drop();
            Requests.RemoveAll(request => request.Until <= now);
        }

        private void Drop() => bytes -= changes.Dequeue().Save?.Length ?? 0;
    }

    // One lock for all: what it guards only puts messages in queues.
    private readonly Lock gate = new();
    private readonly Dictionary<string, Open> documents = new(StringComparer.Ordinal);
    private DateTimeOffset nextSweep;

    /// <summary>
    /// Tells <paramref name="follower"/> how the document stands, and then what comes, until the answer is disposed. <paramref name="version"/> and
    /// <paramref name="state"/> are what the store had a moment ago. What a tab asked for and still waits for is told again.
    /// </summary>
    /// <param name="userId">Whose tab it is, for <see cref="End(string, string)"/>.</param>
    public IDisposable Follow(string key, long version, TState? state, ISparkLiveChannelWriter follower, string? userId = null)
    {
        lock (gate)
        {
            var open = OpenOf(key);
            var since = open.Since(version, state);
            follower.Write(Written(writer =>
            {
                writer.WriteString("type", "state");
                writer.WriteNumber("version", since.Version);
                WriteState?.Invoke(writer, since.State);
            }));
            foreach (var asked in open.Requests.GroupBy(request => (request.Origin, request.Purpose, request.Name)))
                follower.Write(Lease("request", asked.Key.Origin, [.. asked.Select(request => request.Part)], asked.Key.Purpose, recipient: null, asked.Key.Name));
            open.Followers.Add(new Follower(follower, userId));
        }
        return new Following(this, key, follower);
    }

    private sealed class Following(EditorNews<TState> news, string key, ISparkLiveChannelWriter writer) : IDisposable
    {
        public void Dispose() => news.Leave(key, writer);
    }

    private void Leave(string key, ISparkLiveChannelWriter writer)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return;
            var at = open.Followers.FindIndex(follower => follower.Writer == writer);
            if (at >= 0) open.Followers.RemoveAt(at);
            if (open.IsIdle) documents.Remove(key);
        }
    }

    /// <summary>The document's followers and saves, with what expired of every document dropped once in a while.</summary>
    private Open OpenOf(string key)
    {
        var now = time.GetUtcNow();
        if (now >= nextSweep)
        {
            nextSweep = now + Options.Kept;
            foreach (var (other, one) in documents.ToList())
            {
                one.Expire(now - Options.Kept, now);
                if (one.IsIdle) documents.Remove(other);
            }
        }
        if (!documents.TryGetValue(key, out var open)) documents[key] = open = new Open();
        open.Expire(now - Options.Kept, now);
        return open;
    }

    /// <summary>Tells everyone who follows the document a message of the application's own; nothing when nobody does.</summary>
    public void Tell(string key, Action<Utf8JsonWriter> members)
    {
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open) || open.Followers.Count == 0) return;
            var told = Written(members);
            foreach (var follower in open.Followers) follower.Writer.Write(told);
        }
    }

    private void TellChange(string key, Change change, byte[] message)
    {
        lock (gate)
        {
            var open = OpenOf(key);
            open.Keep(change, Options.MaxKeptBytes);
            foreach (var follower in open.Followers) follower.Writer.Write(message);
        }
    }

    /// <summary>How many follow a document.</summary>
    public int Count(string key)
    {
        lock (gate) return documents.TryGetValue(key, out var open) ? open.Followers.Count : 0;
    }

    /// <summary>
    /// The saves after <paramref name="version"/>, in their order, each as JSON. Null when they are not all here: one is not kept any more, or the
    /// document got other content; or the last one, which the store has at <paramref name="stored"/>, is about to be told.
    /// </summary>
    public IReadOnlyList<byte[]>? SavesAfter(string key, long version, long stored)
    {
        List<Change> changes = [];
        lock (gate)
        {
            if (documents.TryGetValue(key, out var open))
            {
                var now = time.GetUtcNow();
                open.Expire(now - Options.Kept, now);
                changes = open.After(version);
            }
        }
        if (changes.Count == 0) return stored > version ? null : [];
        List<byte[]> saves = [];
        foreach (var change in changes)
        {
            if (change.Save is null || change.Version != ++version) return null;
            saves.Add(change.Save);
        }
        return saves;
    }

    /// <summary>
    /// Keeps a save and tells of it. The kept save is <c>version</c>, <c>origin</c> and what <paramref name="save"/> writes; the news is
    /// <c>type</c> (<c>saved</c>), <c>version</c>, <c>origin</c> and what <paramref name="news"/> writes.
    /// </summary>
    public void PublishSave(string key, long version, string? origin, Action<Utf8JsonWriter> save, Action<Utf8JsonWriter>? news = null)
    {
        var kept = Written(writer =>
        {
            writer.WriteNumber("version", version);
            writer.WriteString("origin", NameOf(origin));
            save(writer);
        });
        TellChange(key, new Change(version, kept, State: null, time.GetUtcNow()), Written(writer =>
        {
            writer.WriteString("type", "saved");
            writer.WriteNumber("version", version);
            writer.WriteString("origin", NameOf(origin));
            news?.Invoke(writer);
        }));
    }

    /// <summary>
    /// Tells that the document is another one from here on, at <paramref name="version"/>, so every tab opens it again, the one that did it too.
    /// </summary>
    /// <param name="state">What a tab that follows later is told instead of what the store answered then, when not null.</param>
    public void PublishRestored(string key, long version, TState? state = null)
        => TellChange(key, new Change(version, Save: null, state, time.GetUtcNow()), Written(writer =>
        {
            writer.WriteString("type", "restored");
            writer.WriteNumber("version", version);
        }));

    /// <summary>
    /// Tells of the leases of the document's parts: <c>request</c>, a tab named <paramref name="origin"/> asks the holders for
    /// <paramref name="parts"/>, with its <paramref name="purpose"/>; <c>released</c>, it let them go, for <paramref name="recipient"/> when there
    /// is one; <c>taken</c>, it holds them now.
    /// </summary>
    /// <param name="userId">Whose tab <paramref name="origin"/> is: what one user asked for is never dropped by another's tab of the same name.</param>
    /// <param name="name">The user's display name; the message has a <c>name</c> member only when this is given.</param>
    public void PublishLease(
        string key,
        string lease,
        string? origin,
        IReadOnlyCollection<string> parts,
        string? purpose = null,
        string? recipient = null,
        string? userId = null,
        string? name = null)
    {
        lock (gate)
        {
            bool Theirs(Request request) => request.Origin == origin && request.UserId == userId && parts.Contains(request.Part);
            // What a tab asked for it has once it takes it; until then a holder who was away hears of it when it is back.
            if (lease == "taken" && documents.TryGetValue(key, out var known)) known.Requests.RemoveAll(Theirs);
            if (lease == "request")
            {
                var open = OpenOf(key);
                open.Requests.RemoveAll(Theirs);
                var until = time.GetUtcNow() + (purpose == "command" ? Options.CommandWaits : Options.Kept);
                open.Requests.AddRange(parts.Select(part => new Request(origin, userId, name, part, purpose, until)));
            }
            Tell(key, writer => LeaseMembers(writer, lease, origin, parts, purpose, recipient, name));
        }
    }

    /// <summary>The document is deleted: there is nothing left to follow.</summary>
    public void End(string key)
    {
        lock (gate)
        {
            if (!documents.Remove(key, out var open)) return;
            foreach (var follower in open.Followers) follower.Writer.End();
        }
    }

    /// <summary>
    /// The user may not see the document any more: each of their tabs that follows it hears <c>access-lost</c> and nothing after it, and what they
    /// asked for is forgotten.
    /// </summary>
    public void End(string key, string userId)
    {
        ArgumentNullException.ThrowIfNull(userId);
        lock (gate)
        {
            if (!documents.TryGetValue(key, out var open)) return;
            var told = Written(writer => writer.WriteString("type", "access-lost"));
            foreach (var follower in open.Followers.Where(follower => follower.UserId == userId))
            {
                follower.Writer.Write(told);
                follower.Writer.End();
            }
            open.Followers.RemoveAll(follower => follower.UserId == userId);
            open.Requests.RemoveAll(request => request.UserId == userId);
            if (open.IsIdle) documents.Remove(key);
        }
    }

    private static byte[] Lease(string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose, string? recipient, string? name)
        => Written(writer => LeaseMembers(writer, lease, origin, parts, purpose, recipient, name));

    private static void LeaseMembers(Utf8JsonWriter writer, string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose, string? recipient, string? name)
    {
        writer.WriteString("type", "lease");
        writer.WriteString("lease", lease);
        writer.WriteString("origin", NameOf(origin));
        writer.WriteStartArray("parts");
        foreach (var part in parts) writer.WriteStringValue(part);
        writer.WriteEndArray();
        writer.WriteString("for", purpose);
        writer.WriteString("recipient", recipient);
        if (name is not null) writer.WriteString("name", name);
    }

    private static string? NameOf(string? origin) => origin is { Length: <= 64 } ? origin : null;

    private static byte[] Written(Action<Utf8JsonWriter> members)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            members(writer);
            writer.WriteEndObject();
        }
        return stream.ToArray();
    }
}

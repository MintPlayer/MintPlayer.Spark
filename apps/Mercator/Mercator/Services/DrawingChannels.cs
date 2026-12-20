using System.Text.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Live;

namespace Mercator.Services;

/// <summary>A drawing as the store has it: its content's version, and its coordinate system.</summary>
public readonly record struct StoredDrawing(long Version, string? Crs);

/// <summary>
/// The news of each drawing (docs/mercator_PRD.md D4, S3; docs/spark_live_channels_PRD.md §6.4): whoever follows it hears at once of every save and
/// of the leases of its parts. Until sharing (Stage 4) only the owner does (<see cref="DrawingChannel"/>). In memory: Mercator runs as one instance.
/// <para>
/// News says that there is a save, and a tab fetches the save itself (<see cref="SavesAfter"/>), as a large one would hold up everything else
/// on the tab's socket. The last saves are kept for <see cref="Kept"/>, also for a tab whose connection dropped: it hears how the drawing stands when it
/// is back, and fetches what it missed. Without them it could not go on from another tab's save.
/// </para>
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class DrawingChannels
{
    [Inject] private readonly TimeProvider time;

    /// <summary>How long a save is kept.</summary>
    public static readonly TimeSpan Kept = TimeSpan.FromMinutes(2);

    /// <summary>
    /// The most bytes of saves kept per drawing, beside the last one: whoever follows the drawing still has to fetch that. A large paste goes in several
    /// saves of 3 to 8 MB, a second or more apart, and a tab on a slow line is some of them behind.
    /// </summary>
    public const int MaxKeptBytes = 16 << 20;

    /// <summary>How long a command waits for a part that it asked another tab for (the editor's <c>BORROW_MS</c>, and the way there).</summary>
    private static readonly TimeSpan CommandWaits = TimeSpan.FromSeconds(10);

    /// <summary>A change of the drawing: a save, or without one other content or another coordinate system, for which a tab opens the drawing again.</summary>
    private sealed record Change(long Version, byte[]? Save, string? Crs, DateTimeOffset At);

    /// <summary>A part that a tab asked its holder for, and did not get yet: the holder may be away for a moment.</summary>
    private sealed record Request(string? Origin, string Part, string? Purpose, DateTimeOffset Until);

    private sealed class Open
    {
        private readonly Queue<Change> changes = new();
        private long bytes;

        public List<ISparkLiveChannelWriter> Followers { get; } = [];
        public List<Request> Requests { get; } = [];

        public bool IsIdle => Followers.Count + Requests.Count + changes.Count == 0;

        /// <summary>The drawing as it was last told: what the store answered may be older.</summary>
        public StoredDrawing Since(StoredDrawing stored)
            => new(changes.Select(change => change.Version).Append(stored.Version).Max(), changes.LastOrDefault(change => change.Crs is not null)?.Crs ?? stored.Crs);

        public List<Change> After(long version) => [.. changes.Where(change => change.Version > version)];

        public void Keep(Change change)
        {
            var size = change.Save?.Length ?? 0;
            changes.Enqueue(change);
            bytes += size;
            while (changes.Count > 1 && bytes - size > MaxKeptBytes) Drop();
        }

        public void Expire(DateTimeOffset now)
        {
            while (changes.TryPeek(out var oldest) && oldest.At <= now - Kept) Drop();
            Requests.RemoveAll(request => request.Until <= now);
        }

        private void Drop() => bytes -= changes.Dequeue().Save?.Length ?? 0;
    }

    // One lock for all: what it guards only puts messages in queues.
    private readonly Lock gate = new();
    private readonly Dictionary<string, Open> drawings = new(StringComparer.Ordinal);
    private DateTimeOffset nextSweep;

    /// <summary>
    /// Tells <paramref name="follower"/> how the drawing stands, and then what comes, until the answer is disposed. <paramref name="stored"/> is what
    /// the store had a moment ago. What another tab asked for and still waits for is told again.
    /// </summary>
    public IDisposable Follow(string key, StoredDrawing stored, ISparkLiveChannelWriter follower)
    {
        lock (gate)
        {
            var open = OpenOf(key);
            var (version, crs) = open.Since(stored);
            follower.Write(Written(writer =>
            {
                writer.WriteString("type", "state");
                writer.WriteNumber("version", version);
                writer.WriteString("crs", crs);
            }));
            foreach (var asked in open.Requests.GroupBy(request => (request.Origin, request.Purpose)))
                follower.Write(Lease("request", asked.Key.Origin, [.. asked.Select(request => request.Part)], asked.Key.Purpose, recipient: null));
            open.Followers.Add(follower);
        }
        return new Following(this, key, follower);
    }

    private sealed class Following(DrawingChannels channels, string key, ISparkLiveChannelWriter follower) : IDisposable
    {
        public void Dispose()
        {
            lock (channels.gate)
            {
                if (!channels.drawings.TryGetValue(key, out var open)) return;
                open.Followers.Remove(follower);
                if (open.IsIdle) channels.drawings.Remove(key);
            }
        }
    }

    /// <summary>The drawing's followers and saves, with what expired of every drawing dropped once in a while.</summary>
    private Open OpenOf(string key)
    {
        var now = time.GetUtcNow();
        if (now >= nextSweep)
        {
            nextSweep = now + Kept;
            foreach (var (other, one) in drawings.ToList())
            {
                one.Expire(now);
                if (one.IsIdle) drawings.Remove(other);
            }
        }
        if (!drawings.TryGetValue(key, out var open)) drawings[key] = open = new Open();
        open.Expire(now);
        return open;
    }

    /// <summary>Tells everyone who follows the drawing; nothing when nobody does.</summary>
    private void Tell(string key, Func<byte[]> message)
    {
        lock (gate)
        {
            if (!drawings.TryGetValue(key, out var open) || open.Followers.Count == 0) return;
            var told = message();
            foreach (var follower in open.Followers) follower.Write(told);
        }
    }

    private void TellChange(string key, Change change, byte[] message)
    {
        lock (gate)
        {
            var open = OpenOf(key);
            open.Keep(change);
            foreach (var follower in open.Followers) follower.Write(message);
        }
    }

    /// <summary>How many follow a drawing.</summary>
    public int Count(string key)
    {
        lock (gate) return drawings.TryGetValue(key, out var open) ? open.Followers.Count : 0;
    }

    /// <summary>
    /// The saves after <paramref name="version"/>, in their order, each as JSON. Null when they are not all here: one is not kept any more, or the
    /// drawing got other content; or the last one, which the store has at <paramref name="stored"/>, is about to be told.
    /// </summary>
    public IReadOnlyList<byte[]>? SavesAfter(string key, long version, long stored)
    {
        List<Change> changes = [];
        lock (gate)
        {
            if (drawings.TryGetValue(key, out var open))
            {
                open.Expire(time.GetUtcNow());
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
    /// Keeps a saved batch and tells of it. <paramref name="opsJson"/> is the validated operations array, <paramref name="cellsJson"/> the touched
    /// cells' states as the save stated them, so another tab's next save counts from them (§5.36). <paramref name="entities"/> says whether it changed
    /// anything drawn: a drawing that shows this one reads it again only then.
    /// </summary>
    public void Publish(string key, long version, string? origin, string opsJson, string cellsJson = "[]", long? entityCount = null, bool entities = true)
    {
        var save = Written(writer =>
        {
            writer.WriteNumber("version", version);
            writer.WriteString("origin", NameOf(origin));
            writer.WritePropertyName("ops");
            writer.WriteRawValue(opsJson, skipInputValidation: true);
            writer.WritePropertyName("cells");
            writer.WriteRawValue(cellsJson, skipInputValidation: true);
            if (entityCount is { } count) writer.WriteNumber("entityCount", count);
            else writer.WriteNull("entityCount");
        });
        TellChange(key, new Change(version, save, Crs: null, time.GetUtcNow()), Written(writer =>
        {
            writer.WriteString("type", "saved");
            writer.WriteNumber("version", version);
            writer.WriteString("origin", NameOf(origin));
            writer.WriteBoolean("entities", entities);
        }));
    }

    /// <summary>
    /// Tells of the leases of the drawing's parts (D4, §5.36, docs/mercator_multi_board_PRD.md §8.2): <c>request</c>, a tab named
    /// <paramref name="origin"/> asks the holders for <paramref name="parts"/>, with its <paramref name="purpose"/>; <c>released</c>, it
    /// let them go, for <paramref name="recipient"/> when there is one; <c>taken</c>, it holds them now.
    /// </summary>
    public void PublishLease(string key, string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose = null, string? recipient = null)
    {
        lock (gate)
        {
            // What a tab asked for it has once it takes it; until then a holder who was away hears of it when it is back.
            if (lease == "taken" && drawings.TryGetValue(key, out var known)) known.Requests.RemoveAll(request => request.Origin == origin && parts.Contains(request.Part));
            if (lease == "request")
            {
                var open = OpenOf(key);
                open.Requests.RemoveAll(request => request.Origin == origin && parts.Contains(request.Part));
                open.Requests.AddRange(parts.Select(part => new Request(origin, part, purpose, time.GetUtcNow() + (purpose == "command" ? CommandWaits : Kept))));
            }
            Tell(key, () => Lease(lease, origin, parts, purpose, recipient));
        }
    }

    /// <summary>
    /// Tells that the drawing is another one from here on, so every tab opens it again, the one that did it too: a snapshot was restored (D35, §5.44) or a
    /// file imported into it, and the content is another generation at <paramref name="version"/>; or it got another coordinate system, which is
    /// <paramref name="crs"/> now in any case.
    /// </summary>
    public void PublishRestored(string key, long version, string? crs)
        => TellChange(key, new Change(version, Save: null, crs, time.GetUtcNow()), Written(writer =>
        {
            writer.WriteString("type", "restored");
            writer.WriteNumber("version", version);
        }));

    /// <summary>
    /// Tells that a raster was stored (§5.45): <paramref name="raster"/> is now at
    /// <paramref name="version"/>, its images of <paramref name="imageType"/>, so a tab that shows it drops its copy and
    /// fetches it again, and a tab that had none takes it up. The tab that put it knows already and ignores the news.
    /// </summary>
    public void PublishRaster(string key, string raster, long version, string imageType)
        => Tell(key, () => Written(writer =>
        {
            writer.WriteString("type", "raster");
            writer.WriteString("name", raster);
            writer.WriteNumber("version", version);
            writer.WriteString("imageType", imageType);
        }));

    /// <summary>The drawing is deleted: there is nothing left to follow.</summary>
    public void End(string key)
    {
        lock (gate)
        {
            if (!drawings.Remove(key, out var open)) return;
            foreach (var follower in open.Followers) follower.End();
        }
    }

    private static byte[] Lease(string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose, string? recipient)
        => Written(writer =>
        {
            writer.WriteString("type", "lease");
            writer.WriteString("lease", lease);
            writer.WriteString("origin", NameOf(origin));
            writer.WriteStartArray("parts");
            foreach (var part in parts) writer.WriteStringValue(part);
            writer.WriteEndArray();
            writer.WriteString("for", purpose);
            writer.WriteString("recipient", recipient);
        });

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

/// <summary>
/// A drawing's news for a tab that follows it (docs/spark_live_channels_PRD.md D10): the open drawing, one that it is linked to, or an enclosure.
/// Until sharing (Stage 4) only its owner's tabs may.
/// </summary>
public sealed partial class DrawingChannel : ISparkLiveChannel
{
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly DrawingChannels channels;

    private StoredDrawing stored;

    public static string Kind => "drawing";

    public async Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken)
    {
        if (await drawings.StoredAsync(key, cancellationToken) is not { } found) return false;
        stored = found;
        return true;
    }

    public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => channels.Follow(key, stored, writer);
}

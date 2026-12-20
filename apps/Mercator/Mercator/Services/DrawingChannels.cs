using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Services;

/// <summary>
/// The live channel per drawing (D4, S3): every saved batch of operations goes to every open socket on that drawing, so
/// another tab or device sees it at once. Until sharing (Stage 4) only the owner connects. In memory: Mercator runs as
/// one instance.
/// <para>
/// The last saves are kept for <see cref="Kept"/>, for a tab whose connection dropped: it says which version it has, and gets what it missed
/// (docs/mercator_multi_board_PRD.md §8.2 item 5). Without them it could not go on from another tab's save.
/// </para>
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class DrawingChannels
{
    [Inject] private readonly TimeProvider time;

    /// <summary>How long a save is kept for a tab that comes back.</summary>
    public static readonly TimeSpan Kept = TimeSpan.FromMinutes(2);

    /// <summary>The most bytes of saves kept per drawing: a larger paste is not kept, and a tab that missed it opens the drawing again.</summary>
    public const int MaxKeptBytes = 1 << 20;

    /// <summary>A socket with the messages it still has to get, in the order they were published: a tab applies saves in their order.</summary>
    private sealed class Listener(WebSocket socket)
    {
        private readonly Channel<byte[]> waiting = Channel.CreateUnbounded<byte[]>(new UnboundedChannelOptions { SingleReader = true });

        public void Send(byte[] message) => waiting.Writer.TryWrite(message);

        public void Stop() => waiting.Writer.TryComplete();

        /// <summary>Sends what is waiting until <see cref="Stop"/>, or until the socket is gone.</summary>
        public async Task RunAsync()
        {
            try
            {
                await foreach (var message in waiting.Reader.ReadAllAsync())
                {
                    if (socket.State != WebSocketState.Open) return;
                    await socket.SendAsync(message, WebSocketMessageType.Text, endOfMessage: true, CancellationToken.None);
                }
            }
            catch (Exception ex) when (ex is WebSocketException or ObjectDisposedException or InvalidOperationException)
            {
                // The client went away: the receive loop notices and unregisters it.
            }
        }
    }

    private sealed record Save(long Version, byte[] Message, DateTimeOffset At);

    private sealed class Open
    {
        public Dictionary<Guid, Listener> Listeners { get; } = [];
        private readonly Queue<Save> saves = new();
        private int bytes;

        public bool IsIdle => Listeners.Count + saves.Count == 0;

        public IEnumerable<byte[]> After(long version) => saves.Where(save => save.Version > version).Select(save => save.Message);

        public void Keep(Save save)
        {
            saves.Enqueue(save);
            bytes += save.Message.Length;
            while (bytes > MaxKeptBytes) Drop();
        }

        public void Expire(DateTimeOffset before)
        {
            while (saves.TryPeek(out var oldest) && oldest.At <= before) Drop();
        }

        private void Drop() => bytes -= saves.Dequeue().Message.Length;
    }

    // One lock for all: what it guards only puts messages in queues.
    private readonly Lock gate = new();
    private readonly Dictionary<string, Open> drawings = new(StringComparer.Ordinal);
    private DateTimeOffset nextSweep;

    /// <summary>
    /// Keeps <paramref name="socket"/> registered on the drawing until the client closes it. With <paramref name="since"/>, the content's version
    /// the tab has, it first gets the saves after that.
    /// </summary>
    public async Task RunAsync(string key, WebSocket socket, CancellationToken ct, long? since = null)
    {
        var id = Guid.NewGuid();
        var listener = new Listener(socket);
        lock (gate)
        {
            var open = OpenOf(key);
            if (since is { } version) foreach (var missed in open.After(version)) listener.Send(missed);
            open.Listeners[id] = listener;
        }
        var sending = listener.RunAsync();
        try
        {
            var buffer = new byte[1024];
            // Clients only listen; anything they send is read and dropped, so a close frame is noticed.
            while (socket.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                var received = await socket.ReceiveAsync(buffer, ct);
                if (received.MessageType == WebSocketMessageType.Close)
                {
                    await socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, null, CancellationToken.None);
                    break;
                }
            }
        }
        catch (Exception ex) when (ex is OperationCanceledException or WebSocketException)
        {
            // The client went away.
        }
        finally
        {
            lock (gate)
            {
                if (drawings.TryGetValue(key, out var open))
                {
                    open.Listeners.Remove(id);
                    if (open.IsIdle) drawings.Remove(key);
                }
            }
            listener.Stop();
            await sending;
        }
    }

    /// <summary>The drawing's sockets and saves, with the expired saves of every drawing dropped once in a while.</summary>
    private Open OpenOf(string key)
    {
        var now = time.GetUtcNow();
        if (now >= nextSweep)
        {
            nextSweep = now + Kept;
            foreach (var (other, one) in drawings.ToList())
            {
                one.Expire(now - Kept);
                if (one.IsIdle) drawings.Remove(other);
            }
        }
        if (!drawings.TryGetValue(key, out var open)) drawings[key] = open = new Open();
        open.Expire(now - Kept);
        return open;
    }

    /// <summary>A message to every socket on the drawing; nothing when nobody has it open.</summary>
    private void Send(string key, Func<byte[]> message)
    {
        lock (gate) if (!drawings.TryGetValue(key, out var found) || found.Listeners.Count == 0) return;
        var bytes = message();
        lock (gate)
        {
            if (!drawings.TryGetValue(key, out var open)) return;
            foreach (var listener in open.Listeners.Values) listener.Send(bytes);
        }
    }

    /// <summary>A change of the content: kept for a tab that comes back, too.</summary>
    private void SendVersion(string key, long version, byte[] message)
    {
        lock (gate)
        {
            var open = OpenOf(key);
            open.Keep(new Save(version, message, time.GetUtcNow()));
            foreach (var listener in open.Listeners.Values) listener.Send(message);
        }
    }

    /// <summary>The number of open sockets on a drawing.</summary>
    public int Count(string key)
    {
        lock (gate) return drawings.TryGetValue(key, out var open) ? open.Listeners.Count : 0;
    }

    /// <summary>
    /// Sends a saved batch to every socket on the drawing. <paramref name="opsJson"/> is the validated operations array,
    /// <paramref name="cellsJson"/> the touched cells' states as the save stated them, so another tab's next save counts
    /// from them (§5.36).
    /// </summary>
    public void Publish(string key, long version, string? origin, string opsJson, string cellsJson = "[]", long? entityCount = null)
        => SendVersion(key, version, Message(version, origin, opsJson, cellsJson, entityCount));

    /// <summary>
    /// Tells every socket on the drawing about the leases of its parts (D4, §5.36, docs/mercator_multi_board_PRD.md §8.2): <c>request</c>, a tab
    /// named <paramref name="origin"/> asks the holders for <paramref name="parts"/>, with its <paramref name="purpose"/>; <c>released</c>, it
    /// let them go, for <paramref name="recipient"/> when there is one; <c>taken</c>, it holds them now.
    /// </summary>
    public void PublishLease(string key, string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose = null, string? recipient = null)
        => Send(key, () => Written(writer =>
        {
            writer.WriteString("type", "lease");
            writer.WriteString("lease", lease);
            writer.WriteString("origin", origin is { Length: <= 64 } ? origin : null);
            writer.WriteStartArray("parts");
            foreach (var part in parts) writer.WriteStringValue(part);
            writer.WriteEndArray();
            writer.WriteString("for", purpose);
            writer.WriteString("recipient", recipient);
        }));

    /// <summary>
    /// Tells every socket on the drawing that a snapshot was restored (D35, §5.44): the content is another generation at
    /// <paramref name="version"/>, so every tab opens the drawing again, the one that restored it too.
    /// </summary>
    public void PublishRestored(string key, long version)
        => SendVersion(key, version, Written(writer =>
        {
            writer.WriteString("type", "restored");
            writer.WriteNumber("version", version);
            writer.WriteNull("origin");
        }));

    /// <summary>
    /// Tells every socket on the drawing that a raster was stored (§5.45): <paramref name="raster"/> is now at
    /// <paramref name="version"/>, its images of <paramref name="imageType"/>, so a tab that shows it drops its copy and
    /// fetches it again, and a tab that had none takes it up. The tab that put it knows already and ignores the news.
    /// </summary>
    public void PublishRaster(string key, string raster, long version, string imageType)
        => Send(key, () => Written(writer =>
        {
            writer.WriteString("type", "raster");
            writer.WriteString("name", raster);
            writer.WriteNumber("version", version);
            writer.WriteString("imageType", imageType);
            writer.WriteNull("origin");
        }));

    private static byte[] Message(long version, string? origin, string opsJson, string cellsJson, long? entityCount)
        => Written(writer =>
        {
            writer.WriteString("type", "ops");
            writer.WriteNumber("version", version);
            writer.WriteString("origin", origin is { Length: <= 64 } ? origin : null);
            writer.WritePropertyName("ops");
            writer.WriteRawValue(opsJson, skipInputValidation: true);
            writer.WritePropertyName("cells");
            writer.WriteRawValue(cellsJson, skipInputValidation: true);
            if (entityCount is { } count) writer.WriteNumber("entityCount", count);
            else writer.WriteNull("entityCount");
        });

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

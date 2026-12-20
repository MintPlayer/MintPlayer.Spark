using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Services;

/// <summary>
/// The live channel per drawing (D4, S3): every saved batch of operations goes to every open socket on that drawing, so
/// another tab or device sees it at once. Until sharing (Stage 4) only the owner connects. In memory: Mercator runs as
/// one instance.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed class DrawingChannels
{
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

    private readonly ConcurrentDictionary<string, ConcurrentDictionary<Guid, Listener>> drawings = new();

    /// <summary>Keeps <paramref name="socket"/> registered on the drawing until the client closes it.</summary>
    public async Task RunAsync(string key, WebSocket socket, CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var listeners = drawings.GetOrAdd(key, _ => new());
        var listener = new Listener(socket);
        listeners[id] = listener;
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
            listeners.TryRemove(id, out _);
            listener.Stop();
            await sending;
            if (listeners.IsEmpty) drawings.TryRemove(new KeyValuePair<string, ConcurrentDictionary<Guid, Listener>>(key, listeners));
        }
    }

    /// <summary>The number of open sockets on a drawing.</summary>
    public int Count(string key) => drawings.TryGetValue(key, out var listeners) ? listeners.Count : 0;

    /// <summary>
    /// Sends a saved batch to every socket on the drawing. <paramref name="opsJson"/> is the validated operations array,
    /// <paramref name="cellsJson"/> the touched cells' states as the save stated them, so another tab's next save counts
    /// from them (§5.36).
    /// </summary>
    public void Publish(string key, long version, string? origin, string opsJson, string cellsJson = "[]", long? entityCount = null)
    {
        if (!drawings.TryGetValue(key, out var listeners) || listeners.IsEmpty) return;
        var message = Message(version, origin, opsJson, cellsJson, entityCount);
        foreach (var listener in listeners.Values) listener.Send(message);
    }

    /// <summary>
    /// Tells every socket on the drawing about the leases of its parts (D4, §5.36, docs/mercator_multi_board_PRD.md §8.2): <c>request</c>, a tab
    /// named <paramref name="origin"/> asks the holders for <paramref name="parts"/>, with its <paramref name="purpose"/>; <c>released</c>, it
    /// let them go, for <paramref name="recipient"/> when there is one; <c>taken</c>, it holds them now.
    /// </summary>
    public void PublishLease(string key, string lease, string? origin, IReadOnlyCollection<string> parts, string? purpose = null, string? recipient = null)
    {
        if (!drawings.TryGetValue(key, out var listeners) || listeners.IsEmpty) return;
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("type", "lease");
            writer.WriteString("lease", lease);
            writer.WriteString("origin", origin is { Length: <= 64 } ? origin : null);
            writer.WriteStartArray("parts");
            foreach (var part in parts) writer.WriteStringValue(part);
            writer.WriteEndArray();
            writer.WriteString("for", purpose);
            writer.WriteString("recipient", recipient);
            writer.WriteEndObject();
        }
        var message = stream.ToArray();
        foreach (var listener in listeners.Values) listener.Send(message);
    }

    /// <summary>
    /// Tells every socket on the drawing that a snapshot was restored (D35, §5.44): the content is another generation at
    /// <paramref name="version"/>, so every tab opens the drawing again, the one that restored it too.
    /// </summary>
    public void PublishRestored(string key, long version)
    {
        if (!drawings.TryGetValue(key, out var listeners) || listeners.IsEmpty) return;
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("type", "restored");
            writer.WriteNumber("version", version);
            writer.WriteNull("origin");
            writer.WriteEndObject();
        }
        var message = stream.ToArray();
        foreach (var listener in listeners.Values) listener.Send(message);
    }

    /// <summary>
    /// Tells every socket on the drawing that a raster was stored (§5.45): <paramref name="raster"/> is now at
    /// <paramref name="version"/>, its images of <paramref name="imageType"/>, so a tab that shows it drops its copy and
    /// fetches it again, and a tab that had none takes it up. The tab that put it knows already and ignores the news.
    /// </summary>
    public void PublishRaster(string key, string raster, long version, string imageType)
    {
        if (!drawings.TryGetValue(key, out var listeners) || listeners.IsEmpty) return;
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("type", "raster");
            writer.WriteString("name", raster);
            writer.WriteNumber("version", version);
            writer.WriteString("imageType", imageType);
            writer.WriteNull("origin");
            writer.WriteEndObject();
        }
        var message = stream.ToArray();
        foreach (var listener in listeners.Values) listener.Send(message);
    }

    private static byte[] Message(long version, string? origin, string opsJson, string cellsJson, long? entityCount)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("type", "ops");
            writer.WriteNumber("version", version);
            writer.WriteString("origin", origin is { Length: <= 64 } ? origin : null);
            writer.WritePropertyName("ops");
            writer.WriteRawValue(opsJson, skipInputValidation: true);
            writer.WritePropertyName("cells");
            writer.WriteRawValue(cellsJson, skipInputValidation: true);
            if (entityCount is { } count) writer.WriteNumber("entityCount", count);
            else writer.WriteNull("entityCount");
            writer.WriteEndObject();
        }
        return stream.ToArray();
    }
}

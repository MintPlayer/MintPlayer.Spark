using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text.Json;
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
    private sealed class Listener(WebSocket socket)
    {
        public WebSocket Socket { get; } = socket;
        public SemaphoreSlim SendLock { get; } = new(1, 1);
    }

    private readonly ConcurrentDictionary<string, ConcurrentDictionary<Guid, Listener>> drawings = new();

    /// <summary>Keeps <paramref name="socket"/> registered on the drawing until the client closes it.</summary>
    public async Task RunAsync(string key, WebSocket socket, CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var listeners = drawings.GetOrAdd(key, _ => new());
        listeners[id] = new Listener(socket);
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
        foreach (var listener in listeners.Values)
            _ = SendAsync(listener, message);
    }

    /// <summary>
    /// Tells every socket on the drawing about its editing lease (D4, §5.36): <c>request</c>, a tab named
    /// <paramref name="origin"/> asks the holder to hand it over; <c>released</c>, the holder let it go.
    /// </summary>
    public void PublishLease(string key, string lease, string? origin)
    {
        if (!drawings.TryGetValue(key, out var listeners) || listeners.IsEmpty) return;
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("type", "lease");
            writer.WriteString("lease", lease);
            writer.WriteString("origin", origin is { Length: <= 64 } ? origin : null);
            writer.WriteEndObject();
        }
        var message = stream.ToArray();
        foreach (var listener in listeners.Values)
            _ = SendAsync(listener, message);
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
        foreach (var listener in listeners.Values)
            _ = SendAsync(listener, message);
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
        foreach (var listener in listeners.Values)
            _ = SendAsync(listener, message);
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

    private static async Task SendAsync(Listener listener, byte[] message)
    {
        await listener.SendLock.WaitAsync();
        try
        {
            if (listener.Socket.State == WebSocketState.Open)
                await listener.Socket.SendAsync(message, WebSocketMessageType.Text, endOfMessage: true, CancellationToken.None);
        }
        catch (WebSocketException)
        {
            // The receive loop notices and unregisters it.
        }
        finally
        {
            listener.SendLock.Release();
        }
    }
}

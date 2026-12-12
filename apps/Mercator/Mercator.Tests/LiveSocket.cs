using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;

namespace Mercator.Tests;

/// <summary>
/// A tab's live socket in memory (<see cref="Mercator.Services.DrawingChannels"/>, §5.36): it records every message the
/// channel sends, and its receive loop ends when the test closes it.
/// </summary>
internal sealed class LiveSocket : WebSocket
{
    private readonly TaskCompletionSource closed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly Channel<string> sent = Channel.CreateUnbounded<string>();
    private WebSocketState state = WebSocketState.Open;

    /// <summary>The next message sent, or a failure after five seconds.</summary>
    public async Task<string> NextAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        return await sent.Reader.ReadAsync(timeout.Token);
    }

    /// <summary>Whether a message is waiting.</summary>
    public bool HasMessage => sent.Reader.TryPeek(out _);

    /// <summary>Ends the receive loop, as a client's close frame does.</summary>
    public void Close() => closed.TrySetResult();

    public override WebSocketCloseStatus? CloseStatus => null;
    public override string? CloseStatusDescription => null;
    public override WebSocketState State => state;
    public override string? SubProtocol => null;

    public override void Abort() => state = WebSocketState.Aborted;

    public override Task CloseAsync(WebSocketCloseStatus closeStatus, string? statusDescription, CancellationToken cancellationToken)
    {
        state = WebSocketState.Closed;
        return Task.CompletedTask;
    }

    public override Task CloseOutputAsync(WebSocketCloseStatus closeStatus, string? statusDescription, CancellationToken cancellationToken)
    {
        state = WebSocketState.Closed;
        return Task.CompletedTask;
    }

    public override void Dispose()
    {
    }

    public override async Task<WebSocketReceiveResult> ReceiveAsync(ArraySegment<byte> buffer, CancellationToken cancellationToken)
    {
        await closed.Task.WaitAsync(cancellationToken);
        return new WebSocketReceiveResult(0, WebSocketMessageType.Close, endOfMessage: true);
    }

    public override Task SendAsync(ArraySegment<byte> buffer, WebSocketMessageType messageType, bool endOfMessage, CancellationToken cancellationToken)
    {
        sent.Writer.TryWrite(Encoding.UTF8.GetString(buffer));
        return Task.CompletedTask;
    }
}

using System.Buffers;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Live;

namespace MintPlayer.Spark.Live;

/// <summary>An application's kind of channel (<c>spark.AddLiveChannel&lt;T&gt;()</c>).</summary>
internal sealed record LiveChannelKind(string Kind, Type Type);

/// <summary>
/// A channel of the application's own (<c>open</c> → <c>message</c>… → <c>gone</c>). The connection's worker asks whether the caller may follow it,
/// now and at every <see cref="SparkLiveOptions.Revalidate"/>; its messages wait here for the connection's pump, so a list that is being read holds
/// none of them up (<c>docs/spark_live_channels_PRD.md</c> D5–D9).
/// </summary>
internal sealed class LiveChannelSubscription(LiveConnection connection, string id, Type type, string key, SparkLiveOptions options)
    : LiveSubscription(connection, id)
{
    private readonly Lock gate = new();
    private Writer? writer;
    private IDisposable? following;
    private bool stopped;

    public override async Task<LiveOutcome> EvaluateAsync(IServiceProvider services, CancellationToken cancellationToken)
    {
        var channel = (ISparkLiveChannel)services.GetRequiredService(type);
        var current = Current;
        if (!await channel.MayFollowAsync(key, cancellationToken))
        {
            if (current is null)
                return new LiveOutcome(Error(LiveCodes.Unavailable, LiveCodes.UnavailableMessage), Ends: true);
            // What waits is not for this caller any more. The pump says it and ends the subscription.
            current.End(dropWaiting: true);
            return LiveOutcome.Unchanged;
        }
        if (current is { IsBehind: false })
            return LiveOutcome.Unchanged;

        // The first time, or again for a tab that fell behind: how things stand comes first.
        var next = new Writer(this);
        var started = channel.Follow(key, next);
        IDisposable? drop;
        lock (gate)
        {
            // It may have ended while it started: an unsubscribe comes from the receive loop.
            drop = stopped ? started : following;
            if (!stopped)
                (writer, following) = (next, started);
        }
        drop?.Dispose();
        Connection.WakePump();
        return LiveOutcome.Unchanged;
    }

    private Writer? Current
    {
        get { lock (gate) return writer; }
    }

    /// <summary>The next frame for the pump; <paramref name="last"/> when the subscription ends with it.</summary>
    public bool TryTake(out byte[] frame, out bool last)
    {
        (frame, last) = ([], false);
        return Current?.TryTake(out frame, out last) ?? false;
    }

    public override ValueTask DisposeAsync()
    {
        IDisposable? drop;
        lock (gate)
        {
            stopped = true;
            drop = following;
            (writer, following) = (null, null);
        }
        // Outside the lock: it takes the application's, under which Write is called.
        drop?.Dispose();
        return ValueTask.CompletedTask;
    }

    private sealed class Writer : ISparkLiveChannelWriter
    {
        private readonly LiveChannelSubscription subscription;
        private readonly Lock gate = new();
        private readonly Queue<byte[]> waiting = new();
        private bool behind, ended;

        public Writer(LiveChannelSubscription subscription)
        {
            this.subscription = subscription;
            waiting.Enqueue(Encode("open"));
        }

        public bool IsBehind
        {
            get { lock (gate) return behind; }
        }

        public void Write(ReadOnlyMemory<byte> json)
        {
            var (connection, options) = (subscription.Connection, subscription.Options);
            if (json.Length > options.MaxMessageBytes)
                throw new ArgumentException($"A message of a live channel is news of at most {options.MaxMessageBytes} bytes ({SparkLiveOptions.SectionName}:MaxMessageBytes), and this one has {json.Length}: let the tab fetch what is large over HTTP.", nameof(json));
            var frame = Encode("message", json);
            var full = false;
            lock (gate)
            {
                if (behind || ended)
                    return;
                if (waiting.Count < options.MaxWaitingMessages)
                    waiting.Enqueue(frame);
                else
                {
                    // The tab can't keep up: it hears how things stand when it can, instead of all that led there.
                    waiting.Clear();
                    behind = full = true;
                }
            }
            if (full)
                subscription.MarkDirty(null);
            else
                connection.WakePump();
        }

        public void End() => End(dropWaiting: false);

        public void End(bool dropWaiting)
        {
            lock (gate)
            {
                if (ended)
                    return;
                if (dropWaiting)
                    waiting.Clear();
                ended = true;
                behind = false;
                waiting.Enqueue(Encode("gone"));
            }
            subscription.Connection.WakePump();
        }

        public bool TryTake(out byte[] frame, out bool last)
        {
            lock (gate)
            {
                var found = waiting.TryDequeue(out var next);
                frame = next ?? [];
                last = found && ended && waiting.Count == 0;
                return found;
            }
        }

        private byte[] Encode(string type, ReadOnlyMemory<byte>? message = null)
        {
            var buffer = new ArrayBufferWriter<byte>((message?.Length ?? 0) + 64);
            using (var json = new Utf8JsonWriter(buffer))
            {
                json.WriteStartObject();
                json.WriteString("type", type);
                json.WriteString("sub", subscription.Id);
                if (message is { } value)
                {
                    json.WritePropertyName("message");
                    try
                    {
                        json.WriteRawValue(value.Span);
                    }
                    catch (Exception ex) when (ex is JsonException or ArgumentException)
                    {
                        throw new ArgumentException("A message of a live channel is the JSON of one value.", nameof(message), ex);
                    }
                }
                json.WriteEndObject();
            }
            return buffer.WrittenSpan.ToArray();
        }
    }

    private SparkLiveOptions Options { get; } = options;
}

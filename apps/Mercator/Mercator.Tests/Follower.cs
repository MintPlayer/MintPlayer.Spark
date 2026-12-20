using System.Text.Json;
using MintPlayer.Spark.Abstractions.Live;

namespace Mercator.Tests;

/// <summary>A tab that follows a drawing (<see cref="Mercator.Services.DrawingChannels"/>): it keeps what it is told.</summary>
internal sealed class Follower : ISparkLiveChannelWriter, IDisposable
{
    private readonly Queue<JsonElement> told = new();

    /// <summary>What ends its following.</summary>
    public IDisposable? Following { get; set; }

    public bool Ended { get; private set; }

    public bool HasMessage => told.Count > 0;

    /// <summary>The next message. It is there at once: a channel tells while it is called.</summary>
    public JsonElement Next() => told.Dequeue();

    /// <summary>The next message's type.</summary>
    public string? NextType() => Next().GetProperty("type").GetString();

    public void Write(ReadOnlyMemory<byte> json) => told.Enqueue(JsonDocument.Parse(json.ToArray()).RootElement.Clone());

    public void End() => Ended = true;

    public void Dispose() => Following?.Dispose();
}

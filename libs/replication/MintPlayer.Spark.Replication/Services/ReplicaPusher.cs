using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication.Capture;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Services;

/// <summary>
/// An owner sending a consumer its whole row, or a delete when it has none, outside any write: after a refused
/// write-back (D12, on ETL pairs too), when a consumer lacks a row an update named, and for reconciliation's repairs
/// (D8). The message is published in a session of its own and only names the row. Its values are read when it is sent
/// (D20): the consumer's queue is serial, so they are never older than what was sent before, and a later edit has its own
/// message behind this one.
/// </summary>
[Register(ServiceLifetime.Scoped)]
internal sealed partial class ReplicaPusher
{
    /// <summary>How long a push waits for the feeds after a start: the messages may be handled before the registry was read.</summary>
    private static readonly TimeSpan FeedsWait = TimeSpan.FromSeconds(10);

    [Inject] private readonly OwnerFeeds feeds;
    [Inject] private readonly ReplicaValues replicaValues;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ILogger<ReplicaPusher> logger;

    /// <summary>Sends <paramref name="consumer"/> the row <paramref name="id"/> of <paramref name="collection"/>, as it is when sent.</summary>
    /// <param name="reverts">The push answers a refused write-back of the row (<see cref="ReplicaChange.Reverts"/>).</param>
    public Task PushRowAsync(string consumer, string collection, string id, CancellationToken cancellationToken, bool reverts = false)
        => messageBus.BroadcastAsync(
            ReplicaPush.Row(consumer, collection, id, reverts),
            new BroadcastOptions
            {
                Queue = ReplicaPush.Queue(consumer),
                CoalesceKey = ReplicaPush.Key(consumer, collection, id),
                MaxAttempts = ReplicaCapture.MaxAttempts,
            },
            cancellationToken);

    /// <summary>
    /// What to send for a whole-row push: the row's projection as stored now, or a delete when this module has no such row.
    /// Null when the consumer keeps no copy of the collection.
    /// </summary>
    public async Task<ReplicaChange?> ReadRowAsync(ReplicaPush push, CancellationToken cancellationToken)
    {
        var (collection, id) = (push.Change.Collection, push.Change.Id);
        // Past the wait the push fails and is sent again later; without the feeds it would be dropped as unknown.
        await feeds.Loaded.WaitAsync(FeedsWait, cancellationToken);
        if (feeds.Find(push.Consumer, collection) is not { } feed)
        {
            logger.LogWarning("Not sending {Collection}/{Id} to {Consumer}: it keeps no copy of that collection", collection, id, push.Consumer);
            return null;
        }

        object? entity;
        using (var session = store.OpenSession())
            entity = await session.LoadAsync(feed.SourceType, id, cancellationToken);
        return new ReplicaChange
        {
            Kind = entity is null ? ReplicaChangeKind.Delete : ReplicaChangeKind.Upsert,
            Collection = feed.Feed.Collection,
            Id = id,
            Values = entity is null ? [] : replicaValues.Read(entity, feed.SourceProperties),
            Reverts = push.Change.Reverts,
        };
    }
}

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
/// (D8). Values are read now, and the message is published in a session of its own.
/// </summary>
[Register(ServiceLifetime.Scoped)]
internal sealed partial class ReplicaPusher
{
    [Inject] private readonly OwnerFeeds feeds;
    [Inject] private readonly ReplicaValues replicaValues;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ILogger<ReplicaPusher> logger;

    /// <summary>Sends <paramref name="consumer"/> the row <paramref name="id"/> of <paramref name="collection"/> as it is now.</summary>
    /// <param name="reverts">The push answers a refused write-back of the row (<see cref="ReplicaChange.Reverts"/>).</param>
    public async Task PushRowAsync(string consumer, string collection, string id, CancellationToken cancellationToken, bool reverts = false)
    {
        if (feeds.Find(consumer, collection) is not { } feed)
        {
            logger.LogWarning("Not sending {Collection}/{Id} to {Consumer}: it keeps no copy of that collection", collection, id, consumer);
            return;
        }

        object? entity;
        using (var session = store.OpenSession())
            entity = await session.LoadAsync(feed.SourceType, id, cancellationToken);
        var change = entity is null ? Deleted(feed, id) : Full(feed, entity, id);
        change.Reverts = reverts;
        await PublishAsync(consumer, change, cancellationToken);
    }

    /// <summary>The whole projection of <paramref name="entity"/> for <paramref name="feed"/>.</summary>
    public ReplicaChange Full(OwnerFeed feed, object entity, string id) => new()
    {
        Kind = ReplicaChangeKind.Upsert,
        Collection = feed.Feed.Collection,
        Id = id,
        Values = replicaValues.Read(entity, feed.SourceProperties),
    };

    public static ReplicaChange Deleted(OwnerFeed feed, string id) => new()
    {
        Kind = ReplicaChangeKind.Delete,
        Collection = feed.Feed.Collection,
        Id = id,
    };

    public Task PublishAsync(string consumer, ReplicaChange change, CancellationToken cancellationToken)
        => messageBus.BroadcastAsync(
            new ReplicaPush { Consumer = consumer, Change = change },
            new BroadcastOptions
            {
                Queue = ReplicaPush.Queue(consumer),
                CoalesceKey = ReplicaPush.Key(consumer, change.Collection, change.Id),
                MaxAttempts = ReplicaCapture.MaxAttempts,
            },
            cancellationToken);
}

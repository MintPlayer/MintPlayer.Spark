using MintPlayer.Spark.Replication.Registry;
using MintPlayer.SourceGenerators.Attributes;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Capture;

/// <summary>A consumer of one of this module's collections, as the registry states it.</summary>
internal sealed record OwnerFeed(string Consumer, Type SourceType, RegisteredFeed Feed, ReplicationMode Mode)
{
    /// <summary>The source properties the consumer's copy holds.</summary>
    public IReadOnlyList<string> SourceProperties { get; } = Feed.Members.Select(m => m.Source).Distinct(StringComparer.Ordinal).ToList();
}

/// <summary>
/// This module's consumers, refreshed by the feed manager from the registry. The capture reads it on every save of a
/// source type; only pairs in <see cref="ReplicationMode.Http"/> are pushed to, ETL feeds the others (D13).
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed class OwnerFeeds
{
    private volatile IReadOnlyList<OwnerFeed> feeds = [];
    private readonly TaskCompletionSource loaded = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public IReadOnlyList<OwnerFeed> All => feeds;

    /// <summary>Completes once the feeds have been read from the registry for the first time.</summary>
    public Task Loaded => loaded.Task;

    public bool IsSource(Type type) => feeds.Any(f => f.SourceType == type);

    public IReadOnlyList<OwnerFeed> HttpFeedsFor(Type type)
        => feeds.Where(f => f.SourceType == type && f.Mode == ReplicationMode.Http).ToList();

    public OwnerFeed? Find(string consumer, string collection)
        => feeds.FirstOrDefault(f => string.Equals(f.Consumer, consumer, StringComparison.OrdinalIgnoreCase)
            && string.Equals(f.Feed.Collection, collection, StringComparison.OrdinalIgnoreCase));

    public void Set(IReadOnlyList<OwnerFeed> current)
    {
        feeds = current;
        loaded.TrySetResult();
    }
}

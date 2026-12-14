using System.Reflection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Replication.Capture;
using MintPlayer.Spark.Replication.Endpoints;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Services;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Feeds;

/// <summary>What one reconciliation of a feed did.</summary>
/// <param name="Repaired">The rows sent again, as <c>{collection}/{id}</c>: changed, missing, or deleted on the owner.</param>
internal sealed record ReconcileResult(IReadOnlyList<string> Repaired);

/// <summary>
/// The owner making a consumer's copy match its rows, whatever the capture missed (D8). Both sides digest each row's
/// projected values, keyed by source property, and hash them in 256 buckets by id; only the buckets that differ are
/// compared row by row. A row that differs is sent whole, a row the owner lacks is deleted, both through the consumer's
/// apply endpoint, where a pending write-back still wins (D17). The comparison only names those rows: what is sent is read
/// when it is sent (D20), because the owner's users keep editing while the two sides compare.
/// </summary>
[Register(ServiceLifetime.Scoped)]
internal sealed partial class Reconciler
{
    [Inject] private readonly ModuleClient client;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ReplicaPusher pusher;
    [Inject] private readonly IOptions<SparkReplicationOptions> options;
    [Inject] private readonly ILogger<Reconciler> logger;

    public async Task<ReconcileResult> ReconcileAsync(OwnerFeed feed, CancellationToken cancellationToken)
    {
        var members = feed.SourceProperties
            .Select(source => (source, feed.SourceType.GetProperty(source, BindingFlags.Public | BindingFlags.Instance)
                ?? throw new InvalidOperationException($"{feed.SourceType.Name} has no property '{source}'.")))
            .ToList();

        var digests = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var session = store.OpenSession())
        {
            foreach (var entity in await ReplicaRows.LoadAllAsync(session, feed.SourceType, cancellationToken))
            {
                if (session.GetId(entity) is not { Length: > 0 } id)
                    continue;
                digests[id] = ReplicaRows.Digest(entity, members);
            }
        }

        var me = options.Value.ModuleName;
        var theirs = await client.PostAsync<DigestRequest, DigestResponse>(feed.Consumer, "/spark/replication/digest",
            new DigestRequest { SourceModule = me, Collection = feed.Feed.Collection }, cancellationToken);
        var mine = ReplicationDigest.BucketDigests(digests);
        var differing = Enumerable.Range(0, 256)
            .Where(b => mine[b] != (theirs.Buckets is { Length: 256 } buckets ? buckets[b] : string.Empty))
            .ToArray();
        if (differing.Length == 0)
            return new([]);

        var theirRows = (await client.PostAsync<DigestRequest, DigestResponse>(feed.Consumer, "/spark/replication/digest",
            new DigestRequest { SourceModule = me, Collection = feed.Feed.Collection, Buckets = differing }, cancellationToken)).Rows ?? [];
        var inspect = differing.ToHashSet();

        var repaired = new List<string>();
        foreach (var (id, digest) in digests)
        {
            if (!inspect.Contains(ReplicaDigest.Bucket(id)) || (theirRows.TryGetValue(id, out var their) && their == digest))
                continue;
            await pusher.PushRowAsync(feed.Consumer, feed.Feed.Collection, id, cancellationToken);
            repaired.Add($"{feed.Feed.Collection}/{id}");
        }
        foreach (var id in theirRows.Keys.Where(id => !digests.ContainsKey(id)))
        {
            await pusher.PushRowAsync(feed.Consumer, feed.Feed.Collection, id, cancellationToken);
            repaired.Add($"{feed.Feed.Collection}/{id}");
        }

        logger.LogInformation("Reconciled {Collection} with {Consumer}: {Buckets} bucket(s) differed, {Rows} row(s) sent again",
            feed.Feed.Collection, feed.Consumer, differing.Length, repaired.Count);
        return new(repaired);
    }
}

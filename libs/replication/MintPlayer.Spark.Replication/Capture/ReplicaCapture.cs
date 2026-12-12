using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;

namespace MintPlayer.Spark.Replication.Capture;

/// <summary>
/// Captures every write to a copy or a source type as a delta, in the write's own commit (D5, D6, D12; fixes F-B):
/// <list type="bullet">
/// <item>on a consumer, an edit of a copy becomes a <see cref="ReplicaWriteBack"/> to its owner;</item>
/// <item>on an owner, a write to a source type becomes a <see cref="ReplicaPush"/> to each consumer fed over HTTP.</item>
/// </list>
/// The delta is the server's own diff of the stored row against the one written (History's, in core), so neither the
/// browser's flags nor a tampered request decide what replicates.
/// </summary>
/// <remarks>
/// A before-interceptor in <see cref="InterceptorStage.Finalize"/>: it sees the entity as it will be written, and its
/// message goes into the scope's session, which the save commits. The unchecked helpers of <c>IDatabaseAccess</c> reach
/// it as an <see cref="ISparkUncheckedWriteObserver"/>. A copy written by a replica push never comes here: that write goes
/// around the interceptors (D9), so it cannot echo.
/// </remarks>
internal sealed partial class ReplicaCapture : IBeforeSave, IBeforeDelete, ISparkUncheckedWriteObserver
{
    [Inject] private readonly ReplicaCopies copies;
    [Inject] private readonly OwnerFeeds ownerFeeds;
    [Inject] private readonly ReplicaValues replicaValues;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IMessageOutbox messageBus;
    [Inject] private readonly ISparkCurrentPrincipal currentPrincipal;

    /// <summary>A replication message is never dead-lettered: its retries back off to the queue's last delay (D7).</summary>
    internal const int MaxAttempts = int.MaxValue;

    // Every type: whether it is a source changes as consumers register, and the pipeline caches this answer.
    public bool AppliesTo(Type entityType) => true;

    /// <summary>An owner applying a write-back (a sync) pushes the result to its other consumers too.</summary>
    public bool HandlesSync => true;

    InterceptorStage IBeforeSave.Stage => InterceptorStage.Finalize;
    InterceptorStage IBeforeDelete.Stage => InterceptorStage.Finalize;

    public async ValueTask OnBeforeSaveAsync(SaveContext context)
    {
        if (!Concerns(context.EntityType))
            return;

        var id = context.Id ?? session.GetId(context.Entity);
        if (string.IsNullOrEmpty(id))
        {
            // A create: the store assigns the id when the entity is stored, after the interceptors. Storing it now
            // assigns it; the pipeline's own store of the same tracked entity is then a no-op on every provider.
            await session.StoreAsync(context.Entity);
            id = session.GetId(context.Entity);
        }
        if (string.IsNullOrEmpty(id))
            return;

        await CaptureSaveAsync(context.EntityType, context.Entity, context.Before, id, CancellationToken.None);
    }

    public async ValueTask OnBeforeDeleteAsync(DeleteContext context)
    {
        if (!Concerns(context.EntityType))
            return;

        if (context.IsReplaced)
            await CaptureSaveAsync(context.EntityType, context.Entity, before: null, context.Id, CancellationToken.None);
        else
            await CaptureDeleteAsync(context.EntityType, context.Id, CancellationToken.None);
    }

    public bool Observes(Type entityType) => Concerns(entityType);

    public async ValueTask OnStoringAsync(object entity, CancellationToken cancellationToken = default)
    {
        var type = entity.GetType();
        if (session.GetId(entity) is not { Length: > 0 } id)
            return;

        // An unchecked write has no Before: read the row as stored, so the delta and its base are exact (D18).
        object? before;
        using (var side = store.OpenSession())
            before = await side.LoadAsync(type, id, cancellationToken);
        await CaptureSaveAsync(type, entity, before, id, cancellationToken);
    }

    public async ValueTask OnDeletingAsync(Type entityType, string id, CancellationToken cancellationToken = default)
        => await CaptureDeleteAsync(entityType, id, cancellationToken);

    private bool Concerns(Type type) => copies.For(type) is not null || ownerFeeds.IsSource(type);

    private async Task CaptureSaveAsync(Type type, object entity, object? before, string id, CancellationToken cancellationToken)
    {
        if (copies.For(type) is { } copy)
        {
            await CaptureWriteBackAsync(copy, entity, before, id, cancellationToken);
            return;
        }

        var feeds = ownerFeeds.HttpFeedsFor(type);
        if (feeds.Count == 0)
            return;

        var all = feeds.SelectMany(f => f.SourceProperties).Distinct(StringComparer.Ordinal).ToList();
        var changed = before is null ? all : Changed(type, all, before, entity);
        if (changed.Count == 0)
            return;

        var values = replicaValues.Read(entity, changed);
        foreach (var feed in feeds)
        {
            var mine = before is null ? feed.SourceProperties : feed.SourceProperties.Where(changed.Contains).ToList();
            if (mine.Count == 0)
                continue;
            var change = new ReplicaChange
            {
                Kind = before is null ? ReplicaChangeKind.Upsert : ReplicaChangeKind.Update,
                Collection = feed.Feed.Collection,
                Id = id,
                Values = mine.ToDictionary(p => p, p => values[p], StringComparer.Ordinal),
            };
            await EnqueuePushAsync(feed.Consumer, change, cancellationToken);
        }
    }

    private async Task CaptureWriteBackAsync(ReplicaCopy copy, object entity, object? before, string id, CancellationToken cancellationToken)
    {
        var members = copy.Members.Select(m => m.Property.Name).ToList();
        var changed = before is null ? members : Changed(copy.Type, members, before, entity);
        if (changed.Count == 0)
            return;

        var values = replicaValues.Read(entity, changed);
        var baseValues = before is null ? null : replicaValues.Read(before, changed);
        var change = new ReplicaChange
        {
            Kind = before is null ? ReplicaChangeKind.Upsert : ReplicaChangeKind.Update,
            Collection = copy.Collection,
            Id = id,
            Values = changed.ToDictionary(p => copy.ByCopy(p)!.Source, p => values[p], StringComparer.Ordinal),
            Base = baseValues?.ToDictionary(p => copy.ByCopy(p.Key)!.Source, p => p.Value, StringComparer.Ordinal),
            InitiatorId = currentPrincipal is { IsAuthenticated: true } ? currentPrincipal.Id : null,
        };
        await EnqueueWriteBackAsync(copy.SourceModule, change, cancellationToken);
    }

    private async Task CaptureDeleteAsync(Type type, string id, CancellationToken cancellationToken)
    {
        if (copies.For(type) is { } copy)
        {
            await EnqueueWriteBackAsync(copy.SourceModule, new ReplicaChange
            {
                Kind = ReplicaChangeKind.Delete,
                Collection = copy.Collection,
                Id = id,
                InitiatorId = currentPrincipal is { IsAuthenticated: true } ? currentPrincipal.Id : null,
            }, cancellationToken);
            return;
        }

        foreach (var feed in ownerFeeds.HttpFeedsFor(type))
            await EnqueuePushAsync(feed.Consumer, new ReplicaChange { Kind = ReplicaChangeKind.Delete, Collection = feed.Feed.Collection, Id = id }, cancellationToken);
    }

    private Task EnqueueWriteBackAsync(string owner, ReplicaChange change, CancellationToken cancellationToken)
        => messageBus.EnqueueAsync(
            new ReplicaWriteBack { Owner = owner, Change = change },
            new BroadcastOptions
            {
                Queue = ReplicaWriteBack.Queue(owner),
                CoalesceKey = ReplicaWriteBack.Key(owner, change.Collection, change.Id),
                MaxAttempts = MaxAttempts,
            },
            cancellationToken);

    private Task EnqueuePushAsync(string consumer, ReplicaChange change, CancellationToken cancellationToken)
        => messageBus.EnqueueAsync(
            new ReplicaPush { Consumer = consumer, Change = change },
            new BroadcastOptions
            {
                Queue = ReplicaPush.Queue(consumer),
                CoalesceKey = ReplicaPush.Key(consumer, change.Collection, change.Id),
                MaxAttempts = MaxAttempts,
            },
            cancellationToken);

    private static List<string> Changed(Type type, IEnumerable<string> properties, object before, object after)
        => SparkPropertyDiff.Changed(
                properties.Select(type.GetCachedProperty).OfType<System.Reflection.PropertyInfo>(), before, after)
            .ToList();
}

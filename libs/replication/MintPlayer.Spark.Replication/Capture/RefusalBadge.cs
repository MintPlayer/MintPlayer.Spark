using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Services;

namespace MintPlayer.Spark.Replication.Capture;

/// <summary>
/// Shows a copy's refused edit on its page (D12): a warning with the owner's reason, until the row's next write-back is
/// accepted. The app can tell the user as it happens through <see cref="ISparkReplicationEvents"/>.
/// </summary>
internal sealed partial class RefusalBadge : IAfterLoad
{
    [Inject] private readonly ReplicaCopies copies;
    [Inject] private readonly WriteBackRefusals refusals;
    [Inject] private readonly ISparkStore store;

    // The pipeline caches AppliesTo per type, before the copies may have been scanned: decide per load instead.
    public bool AppliesTo(Type entityType) => true;

    public async ValueTask OnAfterLoadAsync(LoadContext context)
    {
        if (copies.For(context.EntityType) is null || context.PersistentObject.Id is not { Length: > 0 } id)
            return;
        if (await refusals.GetAsync(store.GetCollectionName(context.EntityType), id) is { } refusal)
            context.PersistentObject.AddNotification(
                $"{refusal.Owner} refused the last change of this row: {refusal.Reason}", NotificationKind.Warning);
    }
}

using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Files.Storage;

/// <summary>
/// <see cref="ISparkEntityFiles"/> over the app's <see cref="IFileStore"/>: in the save's batch on a store that joins it.
/// On any other the bytes go to a pending object of the entity before the commit, and move to their name after it
/// (<see cref="ISparkSession.AfterSaveChanges"/>, #756 M7).
/// </summary>
[Register(typeof(ISparkEntityFiles), Microsoft.Extensions.DependencyInjection.ServiceLifetime.Singleton)]
internal sealed partial class SparkEntityFiles : ISparkEntityFiles
{
    [Inject] private readonly IFileStore store;

    public async Task StoreAsync(ISparkSession session, string entityId, string fileId, Stream content, string? contentType, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        if (store is ISessionFileStore joined)
        {
            await joined.StoreInSaveAsync(session, entityId, fileId, content, contentType, cancellationToken);
            return;
        }
        var pending = PendingKey(entityId);
        await store.WriteAsync(pending, content, contentType, cancellationToken);
        MoveAfterCommit(session, pending, store.EntityKey(entityId, fileId));
    }

    public async Task CopyAsync(ISparkSession session, string sourceEntityId, string sourceFileId, string entityId, string fileId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        if (store is ISessionFileStore joined)
        {
            await joined.CopyInSaveAsync(session, sourceEntityId, sourceFileId, entityId, fileId, cancellationToken);
            return;
        }
        var pending = PendingKey(entityId);
        await store.CopyAsync(store.EntityKey(sourceEntityId, sourceFileId), pending, cancellationToken);
        MoveAfterCommit(session, pending, store.EntityKey(entityId, fileId));
    }

    public Task DeleteAsync(ISparkSession session, string entityId, string fileId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        var key = store.EntityKey(entityId, fileId);
        session.AfterSaveChanges(ct => store.DeleteAsync(key, ct));
        return Task.CompletedTask;
    }

    /// <summary>
    /// A new object of the entity, named as an attribute's file is: nothing holds it, so the reconcile removes it after its
    /// grace when the commit never comes, or the move after it never runs.
    /// </summary>
    private string PendingKey(string entityId) => store.EntityKey(entityId, Guid.NewGuid().ToString("N"));

    private void MoveAfterCommit(ISparkSession session, string pending, string key)
        => session.AfterSaveChanges(async ct =>
        {
            await store.CopyAsync(pending, key, ct);
            await store.DeleteAsync(pending, ct);
        });
}

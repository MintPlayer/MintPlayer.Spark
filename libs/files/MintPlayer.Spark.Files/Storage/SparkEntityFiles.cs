using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Files.Storage;

/// <summary>
/// <see cref="ISparkEntityFiles"/> over the app's <see cref="IFileStore"/>: in the save's batch on a store that joins it,
/// at once on any other.
/// </summary>
[Register(typeof(ISparkEntityFiles), Microsoft.Extensions.DependencyInjection.ServiceLifetime.Singleton)]
internal sealed partial class SparkEntityFiles : ISparkEntityFiles
{
    [Inject] private readonly IFileStore store;

    public Task StoreAsync(ISparkSession session, string entityId, string fileId, Stream content, string? contentType, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        return store is ISessionFileStore joined
            ? joined.StoreInSaveAsync(session, entityId, fileId, content, contentType, cancellationToken)
            : store.WriteAsync(store.EntityKey(entityId, fileId), content, contentType, cancellationToken);
    }

    public Task CopyAsync(ISparkSession session, string sourceEntityId, string sourceFileId, string entityId, string fileId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        return store is ISessionFileStore joined
            ? joined.CopyInSaveAsync(session, sourceEntityId, sourceFileId, entityId, fileId, cancellationToken)
            : store.CopyAsync(store.EntityKey(sourceEntityId, sourceFileId), store.EntityKey(entityId, fileId), cancellationToken);
    }
}

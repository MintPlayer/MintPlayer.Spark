namespace MintPlayer.Spark.Replication;

/// <summary>Replication on demand (D8).</summary>
public interface ISparkReplicationControl
{
    /// <summary>
    /// Reads the registry now and reconciles every collection this module owns with every module that copies it, rather
    /// than at the next scheduled check. Returns once the repairs are queued; they reach the consumers through Messaging.
    /// </summary>
    Task ReconcileNowAsync(CancellationToken cancellationToken = default);
}

namespace MintPlayer.Spark.Abstractions.Storage;

/// <summary>
/// Connects a store to its server: waits until the server answers, and creates the database where the options ask for it.
/// <c>SparkStoreStartup</c> runs it first, for the web host and for <c>--spark-migrate</c>.
/// </summary>
/// <remarks>
/// Creating the store itself never connects. So a command that reads no data, such as <c>--spark-verify</c>, may create any
/// service of the application on a machine without a database (#912, D19). A command that does read data calls this first. A provider that has nothing to wait for registers none.
/// </remarks>
public interface ISparkStoreConnection
{
    /// <summary>Returns when the server answers. Throws what the last attempt threw when it never does.</summary>
    Task ConnectAsync(CancellationToken cancellationToken = default);
}

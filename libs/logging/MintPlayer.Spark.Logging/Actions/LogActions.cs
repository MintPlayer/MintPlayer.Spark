using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Logging.Models;

namespace MintPlayer.Spark.Logging.Actions;

/// <summary>The logs screen. Who may read a log is <c>LoggingAccessRules</c>.</summary>
public partial class LogActions : DefaultPersistentObjectActions<Log>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>
    /// Every log: the list behind <c>Custom.Logs</c>. It declares no sort: a log's id is a key, not a time, and a log has
    /// no attribute that orders it (<c>--spark-verify-model</c> refuses a sort column off the query surface).
    /// </summary>
    public IQueryable<Log> Logs() => session.Query<Log>();
}

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>The limits of upload sessions (D34 of docs/mercator_PRD.md, §5.15), bound from <c>Spark:Files:Sessions</c>; code wins.</summary>
public sealed class SparkUploadSessionOptions
{
    public const string SectionName = "Spark:Files:Sessions";

    /// <summary>One batch's parts together: the request's size limit, less the room its framing needs.</summary>
    public long MaxBatchBytes { get; set; } = 64L * 1024 * 1024;

    /// <summary>Parts in one batch.</summary>
    public int MaxPartsPerBatch { get; set; } = 1000;

    /// <summary>Sessions a user may have open at once, over every kind and target.</summary>
    public int MaxOpenSessionsPerUser { get; set; } = 8;

    /// <summary>A session without a batch this long is aborted by the sweeper.</summary>
    public TimeSpan IdleTimeout { get; set; } = TimeSpan.FromHours(1);

    /// <summary>How often the sweeper looks for idle sessions.</summary>
    public TimeSpan SweepInterval { get; set; } = TimeSpan.FromMinutes(5);
}

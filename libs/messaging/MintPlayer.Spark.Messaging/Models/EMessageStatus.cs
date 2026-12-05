namespace MintPlayer.Spark.Messaging.Models;

public enum EMessageStatus
{
    Pending,
    Processing,
    Completed,
    Failed,
    DeadLettered,

    /// <summary>
    /// Merged into a later message with the same <see cref="SparkMessage.CoalesceKey"/>, which handles it (#766 D7).
    /// Terminal, kept for the retention period like Completed.
    /// </summary>
    Superseded,
}

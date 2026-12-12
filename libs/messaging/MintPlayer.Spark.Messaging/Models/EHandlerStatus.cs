namespace MintPlayer.Spark.Messaging.Models;

public enum EHandlerStatus
{
    Pending,
    Completed,
    Failed,
    DeadLettered,

    /// <summary>Not run: the message was merged into a later one with the same coalesce key (#766 D7).</summary>
    Superseded,
}

using System.Text;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Models;

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>
/// What a failing wait says about the messages in a store (#839, #808): each message's status, its times, its
/// attempts and the error each handler stored. The payload is never printed, and neither is anything from the
/// machine's environment.
/// </summary>
internal static class MessageReport
{
    /// <summary>The most messages one report lists, so a busy store gives a short report.</summary>
    private const int Limit = 30;

    /// <summary>Reads every message of <paramref name="store"/> and describes them under <paramref name="label"/>.</summary>
    public static async Task<string> DescribeAsync(string label, ISparkStore store)
    {
        try
        {
            using var session = store.OpenSession();
            var messages = await session.ToListAsync(session.Query<SparkMessage>());
            return Describe(label, messages);
        }
        catch (Exception ex)
        {
            return $"{label}: the messages could not be read ({ex.GetType().Name}: {ex.Message.Split('\n')[0]})";
        }
    }

    public static string Describe(string label, IReadOnlyCollection<SparkMessage> messages)
    {
        var text = new StringBuilder();
        text.Append(label).Append(": ").Append(messages.Count).Append(" message(s)");
        foreach (var message in messages.OrderBy(m => m.CreatedAtUtc).Take(Limit))
        {
            text.AppendLine().Append("  ").Append(Describe(message));
        }
        if (messages.Count > Limit)
            text.AppendLine().Append("  ... ").Append(messages.Count - Limit).Append(" more");
        return text.ToString();
    }

    public static string Describe(SparkMessage message)
    {
        var text = new StringBuilder();
        text.Append(message.Id).Append(" queue=").Append(message.QueueName)
            .Append(" status=").Append(message.Status)
            .Append(" attempts=").Append(message.AttemptCount).Append('/').Append(message.MaxAttempts)
            .Append(" coalesce=").Append(message.CoalesceKey ?? "-")
            .Append(" created=").Append(Time(message.CreatedAtUtc))
            .Append(" queued=").Append(Time(message.QueuedAtUtc))
            .Append(" next=").Append(Time(message.NextAttemptAtUtc))
            .Append(" completed=").Append(Time(message.CompletedAtUtc))
            .Append(" owner=").Append(message.OwnerId ?? "-")
            .Append(" claimUntil=").Append(Time(message.ClaimExpiresAtUtc))
            .Append(" reclaims=").Append(message.ReclaimCount);
        if (message.DeadLetterReason is { } reason)
            text.Append(" deadLetter=").Append(reason);
        foreach (var handler in message.Handlers)
        {
            text.Append(" [").Append(handler.HandlerType.Split(',')[0]).Append(' ').Append(handler.Status)
                .Append(" attempts=").Append(handler.AttemptCount);
            if (!string.IsNullOrEmpty(handler.LastError))
                text.Append(" error=").Append(handler.LastError);
            text.Append(']');
        }
        return text.ToString();
    }

    private static string Time(DateTime? value) => value?.ToString("HH:mm:ss.fff") ?? "-";
}

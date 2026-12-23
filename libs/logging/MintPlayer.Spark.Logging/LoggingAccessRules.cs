using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Logging.Models;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Logging;

/// <summary>
/// Who may read a log (#660 G15). A log that belongs to a record (<see cref="Log.RelatedPersistentObjectId"/>) opens only for a
/// caller who may open that record, through the same gates its own page applies; a missing or expired record refuses it. A log
/// without one follows the <c>Read/Log</c> right alone. The library's <c>security.json</c> grants nothing: an application opts in.
/// </summary>
/// <remarks>The rows of the list pass the same gate. An application narrows further with a rule of its own on <see cref="Log"/>.</remarks>
internal sealed partial class LoggingAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkReadAccess readAccess;

    protected override void Configure(AccessRulesBuilder rules)
        => rules.For<Log>().Using(LoggingRules.RelatedRecord)
            .Check<LoggingAccessRules>(
                "A log opens exactly when the record it belongs to does, and that record can be of any type.",
                async (self, rows, context, cancellationToken) =>
                {
                    // Reading only, as the rights grant nothing else: a log is written by the logger.
                    if (context.Action is not ("Read" or "Query"))
                        return rows;
                    var related = rows.Select(row => row.RelatedPersistentObjectId).Where(id => id is { Length: > 0 }).Cast<string>().ToList();
                    var readable = await self.readAccess.WhichMayReadAsync(related, cancellationToken);
                    return [.. rows.Where(row => row.RelatedPersistentObjectId is not { Length: > 0 } id || readable.Contains(id))];
                });
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class LoggingRules
{
    /// <summary>A log opens exactly when the record it belongs to does.</summary>
    public const string RelatedRecord = "Readable with its record";
}

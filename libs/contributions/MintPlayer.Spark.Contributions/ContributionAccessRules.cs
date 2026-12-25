using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Contributions;

/// <summary>
/// A contribution, and the current version made from it, is reachable exactly when its target is: the caller holds <c>Read</c> on the target type and the target's own
/// row rules let them see that row. Without this, a contribution of a row the caller may not see (a draft, a deleted row) would
/// load by id for anyone holding <c>Read</c> on the contribution type.
/// </summary>
internal sealed partial class ContributionAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkReadAccess readAccess;

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.For<IContribution>().Using(ContributionRules.ReadableTarget)
            .Check<ContributionAccessRules>(
                "A contribution opens exactly when its target does, and each generated contribution type has another target type.",
                (self, rows, _, cancellationToken) => self.WithReadableTargetAsync(rows, row => row.TargetId, cancellationToken));

        rules.For<ICurrentContribution>().Using(ContributionRules.CurrentWithReadableTarget)
            .Check<ContributionAccessRules>(
                "A current version opens exactly when its target does, and each generated type has another target type.",
                (self, rows, _, cancellationToken) => self.WithReadableTargetAsync(rows, row => row.TargetId, cancellationToken));
    }

    private async ValueTask<IReadOnlyCollection<TRow>> WithReadableTargetAsync<TRow>(
        IReadOnlyList<TRow> rows, Func<TRow, string> targetOf, CancellationToken cancellationToken)
    {
        var targets = rows.Select(targetOf).Where(id => !string.IsNullOrEmpty(id)).ToList();
        var readable = await readAccess.WhichMayReadAsync(targets, cancellationToken);
        return [.. rows.Where(row => targetOf(row) is { Length: > 0 } id && readable.Contains(id))];
    }
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class ContributionRules
{
    /// <summary>A contribution opens exactly when its target does.</summary>
    public const string ReadableTarget = "Readable with its target";

    /// <summary>A current version opens exactly when its target does.</summary>
    public const string CurrentWithReadableTarget = "Current version readable with its target";
}

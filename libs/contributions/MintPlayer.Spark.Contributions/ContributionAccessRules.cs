using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Contributions;

/// <summary>
/// A contribution is reachable exactly when its target is: the caller holds <c>Read</c> on the target type and the target's own
/// row rules let them see that row. Without this, a contribution of a row the caller may not see (a draft, a deleted row) would
/// load by id for anyone holding <c>Read</c> on the contribution type.
/// </summary>
internal sealed partial class ContributionAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkReadAccess readAccess;

    protected override void Configure(AccessRulesBuilder rules)
        => rules.For<IContribution>().Using(ContributionRules.ReadableTarget)
            .Check<ContributionAccessRules>(
                "A contribution opens exactly when its target does, and each generated contribution type has another target type.",
                async (self, rows, _, cancellationToken) =>
                {
                    var targets = rows.Select(row => row.TargetId).Where(id => !string.IsNullOrEmpty(id)).ToList();
                    var readable = await self.readAccess.WhichMayReadAsync(targets, cancellationToken);
                    return [.. rows.Where(row => !string.IsNullOrEmpty(row.TargetId) && readable.Contains(row.TargetId))];
                });
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class ContributionRules
{
    /// <summary>A contribution opens exactly when its target does.</summary>
    public const string ReadableTarget = "Readable with its target";
}

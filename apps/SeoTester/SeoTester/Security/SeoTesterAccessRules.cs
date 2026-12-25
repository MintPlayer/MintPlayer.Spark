using MintPlayer.Spark.Abstractions.Authorization;
using SeoTester.Entities;

namespace SeoTester.Security;

/// <summary>
/// Which rows a caller reaches. Sites, runs and pages belong to an organization, and the Organizations package shows them to its
/// members, by the role attributes on each type. So what is left here has no owner.
/// </summary>
public sealed class SeoTesterAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.NoRowRule("The same public reference text for every user (docs/seo_analyzer_PRD.md D32): titles, explanations, weights. Only administrators change it.", typeof(CheckDefinition));
        rules.NoRowRule("The audit log, which only administrators hold a right on.", typeof(AuditLogEntry));
    }
}

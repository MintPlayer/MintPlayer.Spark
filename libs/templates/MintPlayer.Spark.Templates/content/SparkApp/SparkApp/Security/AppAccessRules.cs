using MintPlayer.Spark.Abstractions.Authorization;
using SparkApp.Library.Entities;

namespace SparkApp.Security;

/// <summary>
/// Which rows a caller reaches. App_Data/security.json holds every right on types, attributes and queries; this class holds
/// the rest, for lists, pages, saves, deletes and custom actions alike.
/// </summary>
/// <remarks>
/// Spark refuses to start until every type has a rule here, or a reason to have none. A rule for persons that belong to the
/// user who made them:
/// <code>
/// [Inject] private readonly ISparkCurrentPrincipal principal; // makes the class partial
///
/// public sealed record Me(string? UserId);
///
/// rules.Scope&lt;AppAccessRules, Me&gt;((self, ct) => new(new Me(self.principal.Id)));
/// rules.For&lt;Person&gt;().Using&lt;Me&gt;("Own persons")
///     .Read((row, me) => row.CreatedBy == me.UserId)
///     .WriteAsRead();
/// </code>
/// </remarks>
public sealed partial class AppAccessRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
    {
#if (HasAuth)
        rules.NoRowRule("Sample data: every signed-in user sees every person. Scope the rows before storing anything personal.", typeof(Person));
#else
        rules.NoRowRule("Sample data in an app without sign-in: every visitor sees every person. Scope the rows before storing anything personal.", typeof(Person));
#endif
    }
}

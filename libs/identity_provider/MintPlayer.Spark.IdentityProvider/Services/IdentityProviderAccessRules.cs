using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.IdentityProvider.Models;

namespace MintPlayer.Spark.IdentityProvider.Services;

/// <summary>
/// Who reaches which row of the developer portal (<c>docs/identity_provider_platform_PRD.md</c> D2–D4, D9). An identity-provider
/// administrator, who holds <c>ManageAll/IdentityProvider</c> through the slot <c>identity-provider:administrators</c>, reaches
/// everything.
/// </summary>
internal sealed partial class IdentityProviderAccessRules : SparkAccessRules
{
    [Inject] private readonly OidcPortalAccess? access;
    [Inject] private readonly ISparkSession session;

    internal sealed record Developer(string? UserId, bool ManagesAll);

    /// <summary>For the audit trail alone, which needs a request of its own.</summary>
    internal sealed record Auditor(bool ManagesAll, IReadOnlyList<string> AdminOf);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<IdentityProviderAccessRules, Developer>(async (self, _) => self.access is { } access
            ? new(access.UserId is { Length: > 0 } userId ? userId : null, await access.IsAdministratorAsync())
            : null);
        rules.Scope<IdentityProviderAccessRules, Auditor>(async (self, ct) => await self.AuditorAsync(ct));

        // Members only (D3): an Admin or Developer of the application; testers have no portal access. A new application has no
        // members yet: the interceptor makes its creator the first Admin before the row is checked as saved.
        rules.For<OidcApplication>().Using<Developer>(IdentityProviderRules.OwnApplications)
            .Read((row, me) => me.ManagesAll || row.Members.Any(m =>
                m.UserId == me.UserId
                && m.Status == OidcMemberStatuses.Active
                && (m.Role == OidcMemberRoles.Admin || m.Role == OidcMemberRoles.Developer)))
            .WriteAsRead();

        // Reading is open to whoever holds the type right: the scopes are the menu an application picks from, and discovery
        // publishes most of them anyway. Identity resources (openid, profile, email) are the provider's own. A new API passes
        // because the interceptor makes its creator its first owner first.
        rules.For<OidcResource>().Using<Developer>(IdentityProviderRules.OwnResources)
            .Read((row, me) => true)
            .Write((row, me) => me.ManagesAll || (row.Kind == OidcResourceKinds.Api && row.Owners.Contains(me.UserId!)));

        // An Admin of an application sees its events (D9).
        rules.For<OidcAuditEvent>().Using<Auditor>(IdentityProviderRules.OwnAuditTrail)
            .Read((row, me) => me.ManagesAll || (row.ApplicationId != null && me.AdminOf.Contains(row.ApplicationId)));

        rules.NoRowRule("Every user's grants, which only identity-provider administrators hold a right on (D9).", typeof(OidcGrant));
    }

    private async Task<Auditor?> AuditorAsync(CancellationToken cancellationToken)
    {
        if (access is null)
            return null;
        if (await access.IsAdministratorAsync())
            return new(true, []);
        // From the members view, not a query of the collection (#536 D47, D42).
        return access.UserId is { Length: > 0 } userId
            ? new(false, [.. (await session.ApplicationsAdministeredByAsync(userId, cancellationToken)).Select(a => a.Id.Value)])
            : null;
    }
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class IdentityProviderRules
{
    public const string OwnApplications = "Own applications";

    public const string OwnResources = "Own resources";

    public const string OwnAuditTrail = "Audit trail of own applications";
}

using System.Security.Claims;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Organizations.Models;

namespace MintPlayer.Spark.Organizations.Services;

/// <summary>
/// "The caller is a member of the row's organization, with the role the action requires" (<c>docs/seo_analyzer_PRD.md</c> X11,
/// D18), for every <see cref="IOrganizationOwned"/> type and for <see cref="Organization"/> itself, on every path that asks row
/// security.
/// </summary>
/// <remarks>
/// <para>
/// The scope holds the ids of the caller's memberships whose role is at least <see cref="RequiresOrganizationRoleAttribute.For"/>
/// the type and action, read once per request (<see cref="OrganizationMembershipReader"/>). The rule reaches the query as
/// <c>OrganizationId in ($p0, …)</c>, ANDed with every other rule. Measured in §12 "Spike S13". A row without
/// <c>OrganizationId</c> matches no <c>in</c>, so it is visible to nobody; that is the safe direction.
/// </para>
/// <para>
/// A caller with no membership of the needed role, and an anonymous caller, reach no row. Creating an
/// <see cref="Organization"/> is not row-limited (the creator becomes its Owner); who may create one at all is the type right
/// <c>New/Organization</c>. The system context (background work) is not limited.
/// </para>
/// <para>
/// The package's types are in the model as soon as it is referenced. Without <c>AddOrganizations()</c> there is no scope, so
/// nobody reaches a row.
/// </para>
/// </remarks>
internal sealed partial class OrganizationAccessRules : SparkAccessRules
{
    [Inject] private readonly OrganizationMembershipReader? memberships;
    [Inject] private readonly CurrentOrganization? current;

    /// <summary>An organization id no document holds: random per process, never written anywhere.</summary>
    internal static readonly string[] NoOrganization = ["Organizations/none/" + Guid.NewGuid().ToString("N")];

    /// <summary>The organizations in which the caller holds the role that is asked for.</summary>
    /// <param name="Ids">
    /// Ignores case, for the check of a loaded row in memory: a relational store reads a reference back in its canonical lower
    /// case, while a membership's OrganizationId is a plain string that keeps the case it was written in (#756 M9).
    /// </param>
    /// <param name="Keys">
    /// Typed, so the store matches the document key ignoring case, where a legacy organization keeps "Organizations/…".
    /// </param>
    internal sealed record Allowed(IReadOnlyCollection<string> Ids, Id<Organization>[] Keys);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<OrganizationAccessRules, Allowed>(async (self, context, _) => await self.AllowedForAsync(context));

        rules.For<IOrganizationOwned>().Using<Allowed>(OrganizationRules.MembersOnly)
            .Read((row, me) => me.Ids.Contains(row.OrganizationId))
            .WriteAsRead();

        rules.For<Organization>().Using<Allowed>(OrganizationRules.OwnOrganizations)
            .Read((row, me) => me.Keys.Contains(row.Id))
            .WriteAsRead()
            .New((row, me) => true);
    }

    private async Task<Allowed?> AllowedForAsync(AccessScopeContext context)
    {
        if (memberships is null || current is null)
            return null;

        var ids = await AllowedOrganizationIdsAsync(memberships, context);
        var isQuery = string.Equals(context.Action, "Query", StringComparison.OrdinalIgnoreCase);

        // The switcher (Q-M11a): a list of organization-owned rows shows the chosen organization's only. Lists only: a detail
        // page, an edit, a custom action and a sub-query (the audits of a site the caller opened from elsewhere) keep every
        // organization the role allows, and so does the organization list itself, which the switcher picks from. It only ever
        // narrows.
        if (!typeof(Organization).IsAssignableFrom(context.EntityType) && !context.IsSubQuery && isQuery && ids.Length > 0
            && await current.GetIdAsync() is { } chosen)
            ids = [.. ids.Where(id => string.Equals(id, chosen, StringComparison.OrdinalIgnoreCase))];

        // No organization: the list gets an id no document can hold, so the database answers "none" from the index, where a
        // constant false would read the whole collection and drop it (S13: 170 ms for 10 000 rows, against 7–10 ms). Only for
        // Query, so no row can ever be created or moved into the sentinel.
        if (ids.Length == 0 && isQuery)
            ids = NoOrganization;

        return new(new HashSet<string>(ids, StringComparer.OrdinalIgnoreCase), [.. ids.Select(Id<Organization>.FromTrusted)]);
    }

    private static async Task<string[]> AllowedOrganizationIdsAsync(OrganizationMembershipReader memberships, AccessScopeContext context)
    {
        if (context.User?.FindFirstValue(ClaimTypes.NameIdentifier) is not { Length: > 0 } userId)
            return [];

        var required = RequiresOrganizationRoleAttribute.For(context.EntityType, context.Action);
        var roles = await memberships.GetAsync(userId);
        return [.. roles.Where(r => r.Value >= required).Select(r => r.Key)];
    }
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class OrganizationRules
{
    /// <summary>A row of an organization is its members' alone.</summary>
    public const string MembersOnly = "Members of the row's organization";

    /// <summary>A caller sees the organizations they belong to.</summary>
    public const string OwnOrganizations = "Own organizations";
}

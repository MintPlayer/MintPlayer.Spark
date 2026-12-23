using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Organizations.Models;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Organizations.Actions;

/// <summary>
/// The organizations screen (<c>Custom.Organizations</c>, alias <c>organizations</c>) and its two
/// sub-queries. A library cannot use a <c>Database.X</c> source, which needs a property on the
/// application's context. Which rows each caller sees is <c>OrganizationAccessRules</c> (members only, by
/// role), not these methods: they only scope a sub-query to its parent organization.
/// </summary>
public partial class OrganizationActions : DefaultPersistentObjectActions<Organization>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>Every organization the caller belongs to (the access rule narrows it).</summary>
    public IQueryable<Organization> Organizations() => session.Query<Organization>();
}

/// <summary>Backs <c>Custom.OrganizationMembers</c>, the members list on an organization's page.</summary>
public partial class OrganizationMembershipActions : DefaultPersistentObjectActions<OrganizationMembership>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>The parent organization's members. The parent was authorized by the query endpoint; the rows by the access rule.</summary>
    public IQueryable<OrganizationMembership> OrganizationMembers(CustomQueryArgs args)
        => ParentId(args) is { } organizationId
            ? session.Query<OrganizationMembership>().Where(m => m.OrganizationId == organizationId)
            : Enumerable.Empty<OrganizationMembership>().AsQueryable();

    internal static string? ParentId(CustomQueryArgs args)
        => args.Parent?.Id is { Length: > 0 } id && string.Equals(args.ParentType, nameof(Organization), StringComparison.OrdinalIgnoreCase) ? id : null;
}

/// <summary>Backs <c>Custom.OrganizationInvitations</c>, the pending invitations and join requests on an organization's page (Admins and up).</summary>
public partial class OrganizationInvitationActions : DefaultPersistentObjectActions<OrganizationInvitation>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>The parent organization's pending invitations and join requests; expired ones are hidden by the expiration rule.</summary>
    public IQueryable<OrganizationInvitation> OrganizationInvitations(CustomQueryArgs args)
        => OrganizationMembershipActions.ParentId(args) is { } organizationId
            ? session.Query<OrganizationInvitation>().Where(i => i.OrganizationId == organizationId)
            : Enumerable.Empty<OrganizationInvitation>().AsQueryable();
}

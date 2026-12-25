using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.IdentityProvider.Models;

namespace MintPlayer.Spark.IdentityProvider.Actions;

/// <summary>
/// The applications screen (<c>docs/identity_provider_platform_PRD.md</c> D2, D3, Q1 = A): the generic
/// PersistentObject screens, shipped by the library with <c>Custom.Applications</c> as their query.
/// </summary>
/// <remarks>Which applications a caller reaches is <c>IdentityProviderAccessRules</c>: members only.</remarks>
public partial class OidcApplicationActions : DefaultPersistentObjectActions<OidcApplication>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>The reserved right that lifts the members-only filter.</summary>
    public const string ManageAllResource = "ManageAll/IdentityProvider";

    /// <summary>Every application, narrowed per caller by <c>IdentityProviderAccessRules</c>.</summary>
    public IQueryable<OidcApplication> Applications() => session.Query<OidcApplication>();
}

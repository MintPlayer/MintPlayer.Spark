using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.IdentityProvider.Models;
using MintPlayer.Spark.IdentityProvider.Services;

namespace MintPlayer.Spark.IdentityProvider.Actions;

/// <summary>
/// The audit trail (<c>docs/identity_provider_platform_PRD.md</c> D9): identity-provider administrators see
/// every event; a developer sees the events of the applications they are an Admin of.
/// </summary>
internal partial class OidcAuditEventActions : DefaultPersistentObjectActions<OidcAuditEvent>
{
    [Inject] private readonly ISparkSession session;

    public IQueryable<OidcAuditEvent> AuditEvents() => session.Query<OidcAuditEvent>();
}

/// <summary>Every user's grants, for identity-provider administrators (D9), with a revoke action.</summary>
public partial class OidcGrantActions : DefaultPersistentObjectActions<OidcGrant>
{
    [Inject] private readonly ISparkSession session;

    public IQueryable<OidcGrant> Grants() => session.Query<OidcGrant>();
}

using System.Linq.Expressions;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.IdentityProvider.Models;

namespace MintPlayer.Spark.IdentityProvider.Actions;

/// <summary>
/// The resources screen (<c>docs/identity_provider_platform_PRD.md</c> D1, D4): identity resources and
/// APIs. Every signed-in developer may list them, because an application's scopes are chosen from
/// them; only an API's owners, or an identity-provider administrator, may change one.
/// </summary>
public partial class OidcResourceActions : DefaultPersistentObjectActions<OidcResource>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>Every resource, narrowed for writes by <c>IdentityProviderAccessRules</c>.</summary>
    public IQueryable<OidcResource> Resources() => session.Query<OidcResource>();
}

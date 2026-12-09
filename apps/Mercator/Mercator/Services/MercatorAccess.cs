using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;

namespace Mercator.Services;

/// <summary>Who the caller is, for the rules that depend on ownership (docs/mercator_PRD.md D26).</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MercatorAccess
{
    /// <summary>The group that sees every drawing in the query page (security.json).</summary>
    public const string AdministratorGroup = "Administrator";

    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly IGroupMembershipProvider groups;

    private bool? isAdministrator;

    public string? UserId => currentUser.IsAuthenticated ? currentUser.Id : null;

    public async Task<bool> IsAdministratorAsync()
        => isAdministrator ??= UserId is not null
            && (await groups.GetCurrentUserGroupsAsync()).Contains(AdministratorGroup, StringComparer.OrdinalIgnoreCase);
}

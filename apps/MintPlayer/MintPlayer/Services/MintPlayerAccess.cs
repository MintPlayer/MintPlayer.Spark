using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;

namespace MintPlayer.Services;

/// <summary>Who the caller is, for the rules that depend on ownership.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MintPlayerAccess
{
    [Inject] private readonly ISparkCurrentPrincipal currentUser;

    public string? UserId => currentUser.IsAuthenticated ? currentUser.Id : null;
}

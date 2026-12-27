using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;

namespace Mintbeats.Security;

/// <summary>
/// The gallery's door (docs/mintbeats_PRD.md D43): <c>Mintbeats:Gallery:Enabled</c>, off unless the server's settings open it.
/// Every right on a published song belongs to one of these two groups, and a caller is in them only while it is open. So a
/// closed gallery has no menu entry, no list and no page, whoever asks.
/// </summary>
public sealed partial class GalleryMembership : IGroupMembershipProvider, IGroupIdMembershipProvider
{
    public const string EnabledSetting = "Mintbeats:Gallery:Enabled";

    /// <summary>Everybody, signed in or not.</summary>
    public static readonly Guid Visitors = new("ca0e0000-0000-4000-8000-000000000002");

    /// <summary>Those who are signed in.</summary>
    public static readonly Guid Members = new("ca0e0000-0000-4000-8000-000000000003");

    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly ISparkCurrentPrincipal currentUser;

    public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
        => Task.FromResult<IEnumerable<string>>([]);

    public Task<IEnumerable<Guid>> GetCurrentUserGroupIdsAsync(CancellationToken cancellationToken = default)
        => Task.FromResult<IEnumerable<Guid>>(!IsOpen(configuration) ? [] : currentUser.IsAuthenticated ? [Visitors, Members] : [Visitors]);

    public static bool IsOpen(IConfiguration configuration) => configuration.GetValue(EnabledSetting, false);
}

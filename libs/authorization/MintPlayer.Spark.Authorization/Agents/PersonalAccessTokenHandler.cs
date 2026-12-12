using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Spark.Authorization.Agents;

/// <summary>
/// Validates <c>Authorization: Bearer spat_…</c> (MCP PRD D11). Run only by the Mcp package on <c>/mcp</c>: the
/// scheme is not one of Spark's web credentials, so a personal access token opens nothing else.
/// </summary>
/// <remarks>
/// A token is accepted only when its grant exists (revocation is deletion), the hash matches, it has not expired,
/// its user exists and is not locked out, and the user's security stamp is the one the token was created under
/// (a password change or a removed sign-in method revokes every token). The principal carries the local user id
/// as <c>sub</c> and as <see cref="ClaimTypes.NameIdentifier"/> (what application code reads, as from a cookie),
/// the grant id, and the role and group claims of the user's cookie (<see cref="IAgentRoleClaimsProvider"/>), nothing
/// else: groups and roles come from the store per request (§4.6), never the token.
/// A refusal never says which check failed, and nothing here logs the token.
/// </remarks>
internal sealed partial class PersonalAccessTokenHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    // The generator forwards AuthenticationHandler's current constructor (options, logger, encoder), never the
    // obsolete one taking ISystemClock (MintPlayer.SourceGenerators 14, Dotnet.Tools#222).
    [Inject] private readonly AgentGrantStore grants;
    [Inject] private readonly AgentRequestUser users;
    [Inject] private readonly IAgentRoleClaimsProvider roleClaims;
    [Inject] private readonly TimeProvider time;

    private const string BearerPrefix = "Bearer ";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers.Authorization.ToString();
        if (!header.StartsWith(BearerPrefix + PersonalAccessTokens.Prefix, StringComparison.Ordinal))
            return AuthenticateResult.NoResult();

        var token = header[BearerPrefix.Length..].Trim();
        if (!PersonalAccessTokens.TryParse(token, out var userId, out var tokenId))
            return Refuse("malformed");

        var grant = await grants.GetAsync(AgentGrantIds.PersonalAccessToken(userId, tokenId).Value, Context.RequestAborted);
        if (grant is null || grant.Kind != EAgentKind.PersonalAccessToken
            || !string.Equals(grant.UserId, userId, StringComparison.OrdinalIgnoreCase)
            || !PersonalAccessTokens.Matches(token, grant.TokenHash))
        {
            return Refuse("unknown or revoked");
        }

        var now = time.GetUtcNow();
        if (grant.ExpiresAt is not { } expires || expires <= now)
            return Refuse("expired", grant.Id.Value);

        var user = await users.GetAsync(grant.UserId, Context.RequestAborted);
        if (user is null)
            return Refuse("user deleted", grant.Id.Value);
        if (!string.Equals(user.SecurityStamp ?? string.Empty, grant.SecurityStamp ?? string.Empty, StringComparison.Ordinal))
            return Refuse("security stamp changed", grant.Id.Value);
        if (AgentRequestUser.IsLockedOut(user, now))
            return Refuse("user locked out", grant.Id.Value);

        await grants.TouchAsync(grant, Context.RequestAborted);

        // The roles and groups the user's sign-in cookie carries, made now: application code that tests User.IsInRole
        // treats the agent as the user, and a removed role is gone on the next call.
        var roles = await roleClaims.GetAsync(user, Context.RequestAborted);
        var identity = new ClaimsIdentity(
            [
                new Claim("sub", grant.UserId),
                // The local id under the name application code reads too (Actions, row policies, quotas), as a cookie carries it.
                new Claim(ClaimTypes.NameIdentifier, grant.UserId),
                new Claim("name", user.UserName ?? grant.UserId),
                new Claim(PersonalAccessTokens.GrantClaim, grant.Id.Value),
                .. roles.Claims,
            ],
            Scheme.Name, "name", roles.RoleClaimType);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name));
    }

    private AuthenticateResult Refuse(string reason, string? grantId = null)
    {
        LogRefused(Logger, reason, grantId ?? "-");
        return AuthenticateResult.Fail("The personal access token is not valid.");
    }

    [LoggerMessage(EventId = 7310, EventName = "SparkPersonalAccessTokenRefused", Level = LogLevel.Information,
        Message = "Personal access token refused ({Reason}), grant {GrantId}.")]
    private static partial void LogRefused(ILogger logger, string reason, string grantId);
}

using ExternalLoginErrors = MintPlayer.Spark.Authorization.Extensions.SparkAuthenticationExtensions.ExternalLoginErrors;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Endpoints.Account;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;

namespace MintPlayer.Spark.Authorization.Endpoints.ExternalLogin;

/// <summary>
/// Detaches an external login from the signed-in user, unless it is the last way in.
/// </summary>
[MemberOf<SparkAuthGroup>]
internal sealed partial class UnlinkExternalLogin<TUser> : IPostEndpoint
    where TUser : SparkUser, new()
{
    public static string Path => "/external-logins/unlink";

    /// <summary>
    /// Every linking mode but <see cref="SparkExternalLoginLinking.Disabled"/>. Under
    /// <see cref="SparkExternalLoginLinking.ConfirmByEmail"/> too, although attaching is mailed there:
    /// without unlink, links would accumulate with no way to undo one.
    /// </summary>
    static bool IEndpointBase.IsEnabled(IServiceProvider services)
        => SparkAuthFeatures.ExternalLoginLinking(services) != SparkExternalLoginLinking.Disabled;

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
    {
        builder
            .RequireAuthorization()
            .WithMetadata(new RequireAntiforgeryTokenAttribute(true));
    }

    [QueryParam] public string? Provider { get; set; }
    [QueryParam] public string? ProviderKey { get; set; }

    [Inject] private readonly UserManager<TUser> userManager;
    [Inject] private readonly SignInManager<TUser> signInManager;
    [Inject] private readonly IOptions<SparkAuthenticationOptions> options;
    [Inject] private readonly IUserStore<TUser> store;
    [Inject] private readonly IRemovedSignInMethod removed;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var provider = Provider ?? string.Empty;
        var providerKey = ProviderKey ?? string.Empty;

        var user = await userManager.GetUserAsync(httpContext.User);
        if (user is null)
            return Results.Unauthorized();

        var logins = await userManager.GetLoginsAsync(user);
        if (!logins.Any(l =>
                string.Equals(l.LoginProvider, provider, StringComparison.Ordinal)
                && string.Equals(l.ProviderKey, providerKey, StringComparison.Ordinal)))
        {
            return Results.BadRequest(new { error = ExternalLoginErrors.LoginNotFound });
        }

        // ⚠️ The guard. Removing the last way in is permanent: no password to fall back on, no
        // provider left to prove ownership, and no self-service route back. Identity will happily
        // do it.
        //
        // A passkey is a credential too, so it counts toward "is this the last way in". Without
        // that, an account holding a working passkey would be refused permission to unlink its only
        // external login — the guard failing closed, but wrongly.
        if (SparkCredentialInventory.WouldRemoveLastCredential(
                logins.Count, await userManager.HasPasswordAsync(user), options.Value.LocalCredentials,
                (await userManager.GetPasskeysAsync(user)).Count, options.Value.Passkeys))
        {
            return Results.BadRequest(new { error = ExternalLoginErrors.LastCredential });
        }

        // Not UserManager.RemoveLoginAsync: that renews the security stamp, which signs the user out on every device. Only the
        // sessions this login started have to end (#919 D12).
        if (store is not IUserLoginStore<TUser> loginStore)
            return Results.BadRequest(new { error = ExternalLoginErrors.UnlinkFailed });
        await loginStore.RemoveLoginAsync(user, provider, providerKey, CancellationToken.None);
        var result = await userManager.UpdateAsync(user);
        if (!result.Succeeded)
            return Results.BadRequest(new { error = ExternalLoginErrors.UnlinkFailed });

        await removed.EndAsync(user.Id!, startedWith => SignInMethods.IsExternal(startedWith, provider, providerKey));
        // This device stays signed in, with a new session, also when that login started it.
        await SparkAccount.RefreshUnchangedCookieAsync(signInManager, httpContext.User, user);
        return Results.Ok(new { unlinked = true });
    }
}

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
/// Completes a link ceremony started by <see cref="LinkExternalLoginChallenge{TUser}"/>.
/// </summary>
[MemberOf<SparkAuthGroup>]
internal sealed partial class LinkExternalLoginCallback<TUser> : IGetEndpoint
    where TUser : SparkUser, new()
{
    public static string Path => "/link-external-login-callback";

    /// <summary><see cref="SparkExternalLoginLinking.WhenSignedIn"/> only, like <see cref="LinkExternalLoginChallenge{TUser}"/>.</summary>
    static bool IEndpointBase.IsEnabled(IServiceProvider services)
        => SparkAuthFeatures.ExternalLoginLinking(services) == SparkExternalLoginLinking.WhenSignedIn;

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
    {
        builder.RequireAuthorization();
    }

    [QueryParam] public string? ReturnUrl { get; set; }

    [Inject] private readonly SignInManager<TUser> signInManager;
    [Inject] private readonly UserManager<TUser> userManager;
    [Inject] private readonly IAntiforgery antiforgery;
    [Inject] private readonly IOptions<SparkAuthenticationOptions> options;
    [Inject] private readonly Abstractions.Authentication.ISparkReauthentication reauthentication;

    /// <summary>As long as the framework keeps the state of a sign-in at a provider.</summary>
    private static readonly TimeSpan AtTheProvider = TimeSpan.FromMinutes(15);

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var returnUrl = ReturnUrl;
        var safeReturnUrl = SparkAuthenticationExtensions.SanitizeReturnUrl(
            string.IsNullOrEmpty(returnUrl) ? null : returnUrl);

        var user = await userManager.GetUserAsync(httpContext.User);
        if (user is null)
            return SparkAuthenticationExtensions.ExternalLoginOutcome(httpContext, safeReturnUrl, ExternalLoginErrors.SignInToLink);

        var info = await signInManager.GetExternalLoginInfoAsync(
            await userManager.GetUserIdAsync(user));
        if (info is null)
            return SparkAuthenticationExtensions.ExternalLoginOutcome(httpContext, safeReturnUrl, ExternalLoginErrors.NoLoginInfo);

        // The challenge asked for it, and its state is this user's. Again here, with the time a person may take at the provider, so
        // that a login can't be added however an external cookie came about (#919 D15).
        if (!await reauthentication.IsWithinAsync(options.Value.AccountChangeMaxAge + AtTheProvider))
            return SparkAuthenticationExtensions.ExternalLoginOutcome(httpContext, safeReturnUrl, ExternalLoginErrors.ReauthenticationRequired);

        var result = await userManager.AddLoginAsync(user, info);
        if (!result.Succeeded)
        {
            // Told apart deliberately. "Already attached somewhere" is a fact about the world the
            // user can act on — sign in with it, or detach it there first — while a store failure is
            // not, and reporting them the same way sends people looking for the wrong problem.
            var error = result.Errors.Any(e => e.Code == "LoginAlreadyAssociated")
                ? ExternalLoginErrors.LoginAlreadyAssociated
                : ExternalLoginErrors.LinkFailed;
            return SparkAuthenticationExtensions.ExternalLoginOutcome(httpContext, safeReturnUrl, error);
        }

        // The provider's OAuth tokens, stored as a sign-in with the provider stores them (ExternalLoginCallback): an app
        // that calls the provider's API as this user must find them whether the login was the first one or linked later.
        // Only after the login is attached, so a refused link stores nothing.
        if (info.AuthenticationTokens is not null)
        {
            foreach (var token in info.AuthenticationTokens)
            {
                await userManager.SetAuthenticationTokenAsync(
                    user, info.LoginProvider, token.Name, token.Value);
            }
        }

        // Nothing about the session changed except which credentials reach it, and the external
        // cookie is spent; refreshing keeps this consistent with the unlink path.
        await SparkAccount.RefreshUnchangedCookieAsync(signInManager, httpContext.User, user);
        antiforgery.GetAndStoreTokens(httpContext);
        return SparkAuthenticationExtensions.ExternalLoginOutcome(httpContext, safeReturnUrl, error: null);
    }
}

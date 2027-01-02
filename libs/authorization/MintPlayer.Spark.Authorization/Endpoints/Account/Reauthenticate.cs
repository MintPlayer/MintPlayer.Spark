using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;

namespace MintPlayer.Spark.Authorization.Endpoints.Account;

/// <summary>
/// <c>GET /spark/auth/manage/reauthenticate</c>: whether the signed-in user proved who they are recently, and if not, how
/// they can (<c>docs/sign_in_sessions_PRD.md</c> D14, D16).
/// </summary>
[MemberOf<SparkAuthManageGroup>]
internal sealed partial class ReauthenticationState<TUser> : IGetEndpoint
    where TUser : SparkUser, new()
{
    public static string Path => "/reauthenticate";

    [Inject] private readonly UserManager<TUser> userManager;
    [Inject] private readonly ISparkReauthentication reauthentication;
    [Inject] private readonly IOptions<SparkAuthenticationOptions> options;
    [Inject] private readonly IAuthenticationSchemeProvider schemes;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        if (await userManager.GetUserAsync(httpContext.User) is not { } user)
            return Results.NotFound();

        // Only what this account has and this app still accepts. Signing in again is always possible, so it isn't listed.
        var offered = (await ExternalAuthenticationSchemes.GetInteractiveAsync(schemes)).Select(s => s.Name).ToHashSet(StringComparer.Ordinal);
        httpContext.Response.Headers.CacheControl = "no-store";
        return Results.Ok(new SparkReauthenticationState(
            await reauthentication.IsRecentAsync(),
            options.Value.LocalCredentials != SparkLocalCredentials.Disabled && await userManager.HasPasswordAsync(user),
            options.Value.Passkeys == SparkPasskeys.Enabled && (await userManager.GetPasskeysAsync(user)).Count > 0,
            [.. (await userManager.GetLoginsAsync(user)).Select(l => l.LoginProvider).Where(offered.Contains).Distinct(StringComparer.Ordinal)]));
    }
}

/// <summary><c>POST /spark/auth/manage/reauthenticate/passkey-options</c>: starts a ceremony for one of this user's own passkeys.</summary>
[MemberOf<SparkAuthManageGroup>]
internal sealed partial class ReauthenticationPasskeyOptions<TUser> : IPostEndpoint
    where TUser : SparkUser, new()
{
    public static string Path => "/reauthenticate/passkey-options";

    static bool IEndpointBase.IsEnabled(IServiceProvider services) => SparkAuthFeatures.Passkeys(services);

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.WithMetadata(new RequireAntiforgeryTokenAttribute(true));

    [Inject] private readonly UserManager<TUser> userManager;
    [Inject] private readonly SignInManager<TUser> signInManager;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
        // With the user, unlike a sign-in's: this caller is signed in, and learns nothing but their own passkeys.
        => await userManager.GetUserAsync(httpContext.User) is { } user
            ? Results.Text(await signInManager.MakePasskeyRequestOptionsAsync(user), "application/json")
            : Results.NotFound();
}

/// <summary>
/// <c>POST /spark/auth/manage/reauthenticate</c>: the proof, by the password or by a passkey. The session is replaced, so a
/// copy of the cookie from before has no part in it.
/// </summary>
/// <remarks>
/// ⚠️ Every refusal is a 400 with <c>reauthentication_failed</c>, and a lockout its own code, as at the sign-in. Not a 401: the
/// user is still signed in, and the client treats a 401 as signed out.
/// </remarks>
[MemberOf<SparkAuthManageGroup>]
internal sealed partial class Reauthenticate<TUser> : IPostEndpoint<SparkReauthenticationRequest>
    where TUser : SparkUser, new()
{
    public static string Path => "/reauthenticate";

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
        => builder.WithMetadata(new RequireAntiforgeryTokenAttribute(true));

    [Inject] private readonly UserManager<TUser> userManager;
    [Inject] private readonly SignInManager<TUser> signInManager;
    [Inject] private readonly IOptions<SparkAuthenticationOptions> options;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure)
        => SparkAccount.BindFailed(context, failure);

    public override async Task<IResult> HandleAsync(SparkReauthenticationRequest request, CancellationToken cancellationToken)
    {
        var context = httpContextAccessor.HttpContext!;
        if (await userManager.GetUserAsync(context.User) is not { } user || signInManager is not SparkSignInManager<TUser> spark)
            return Results.NotFound();

        // Before the passkey too: a locked account adds no way to sign in, whoever asks.
        if (await userManager.IsLockedOutAsync(user))
            return Refused("locked_out");

        if (!string.IsNullOrEmpty(request.CredentialJson))
        {
            if (options.Value.Passkeys != SparkPasskeys.Enabled || !await IsOwnPasskeyAsync(user, request.CredentialJson))
                return Refused("reauthentication_failed");
        }
        else if (!string.IsNullOrEmpty(request.Password) && options.Value.LocalCredentials != SparkLocalCredentials.Disabled)
        {
            var check = await signInManager.CheckPasswordSignInAsync(user, request.Password, lockoutOnFailure: true);
            if (!check.Succeeded)
                return Refused(check.IsLockedOut ? "locked_out" : "reauthentication_failed");
        }
        else
        {
            return Refused("reauthentication_failed");
        }

        return await spark.ProvenAsync(user) ? Results.Ok() : Refused("reauthentication_failed");
    }

    private async Task<bool> IsOwnPasskeyAsync(TUser user, string credentialJson)
    {
        PasskeyAssertionResult<TUser> assertion;
        try
        {
            assertion = await signInManager.PerformPasskeyAssertionAsync(credentialJson);
        }
        catch (Exception ex) when (ex is InvalidOperationException || PasskeyEndpoints.IsCeremonyInputFailure(ex))
        {
            // No ceremony under way (expired, or answered before), or an answer that isn't one.
            return false;
        }

        // ⚠️ The framework resolves the user from the credential, and verifies the person only when the app's options ask for
        // it. Here it has to be this user, and the device has to have seen a fingerprint, a face or a PIN.
        return assertion.Succeeded
            && string.Equals(assertion.User.Id, user.Id, StringComparison.Ordinal)
            && assertion.Passkey.IsUserVerified
            && (await userManager.AddOrUpdatePasskeyAsync(user, assertion.Passkey)).Succeeded;
    }

    private static IResult Refused(string error) => Results.BadRequest(new { error });
}

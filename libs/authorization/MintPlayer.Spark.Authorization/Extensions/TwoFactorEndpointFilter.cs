using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.Data;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Authorization.Endpoints.Account;
using MintPlayer.Spark.Authorization.Identity;

namespace MintPlayer.Spark.Authorization.Extensions;

/// <summary>
/// What Spark adds to Microsoft's <c>POST /manage/2fa</c> (<c>docs/sign_in_sessions_PRD.md</c> D10, D15). As it comes, it gives
/// any signed-in session the authenticator's shared key, also for an empty request, and lets it switch two factors off.
/// </summary>
internal sealed class TwoFactorEndpointFilter<TUser> : IEndpointFilter
    where TUser : SparkUser, new()
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        var services = http.RequestServices;
        var signInManager = services.GetRequiredService<SignInManager<TUser>>();
        var userManager = signInManager.UserManager;
        var request = context.Arguments.OfType<TwoFactorRequest>().FirstOrDefault();
        if (request is null || await userManager.GetUserAsync(http.User) is not { } user)
            return await next(context);

        // The answer can hold the key and recovery codes.
        http.Response.Headers.CacheControl = "no-store";

        if (!await services.GetRequiredService<ISparkReauthentication>().IsRecentAsync())
        {
            if (request.Enable is not null || request.ResetSharedKey || request.ResetRecoveryCodes)
                return SparkAccount.ReauthenticationRequired();

            // Without proof: how things stand, and no key. Not through Microsoft's handler, which makes a key when there is none.
            if (request.ForgetMachine)
                await signInManager.ForgetTwoFactorClientAsync();
            return TypedResults.Ok(new TwoFactorResponse
            {
                SharedKey = string.Empty,
                RecoveryCodesLeft = await userManager.CountRecoveryCodesAsync(user),
                IsTwoFactorEnabled = await userManager.GetTwoFactorEnabledAsync(user),
                IsMachineRemembered = await signInManager.IsTwoFactorClientRememberedAsync(user),
            });
        }

        // A first key, made by opening the page, protects nothing yet. Microsoft's handler makes it with a new security stamp,
        // which would sign the user out on every other device.
        if (string.IsNullOrEmpty(await userManager.GetAuthenticatorKeyAsync(user))
            && services.GetRequiredService<IUserStore<TUser>>() is IUserAuthenticatorKeyStore<TUser> keys)
        {
            await keys.SetAuthenticatorKeyAsync(user, userManager.GenerateNewAuthenticatorKey(), http.RequestAborted);
            await userManager.UpdateAsync(user);
        }

        var stamp = await userManager.GetSecurityStampAsync(user);
        var result = await next(context);

        // A new stamp ended every session of the user. This device goes on, with a new one.
        if (!string.Equals(stamp, await userManager.GetSecurityStampAsync(user), StringComparison.Ordinal))
            await SparkAccount.RefreshCookieAsync(signInManager, http.User, user);
        return result;
    }
}

using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Authentication;

namespace MintPlayer.Spark.Authorization.Identity;

/// <summary>
/// The sign-in cookie of a Spark app: ASP.NET Core's, which also has to name a <see cref="SignInSession"/> that exists. So
/// signing out ends the cookie on the server, and a copy of it is anonymous (<c>docs/sign_in_sessions_PRD.md</c>).
/// </summary>
/// <remarks>
/// <para>
/// <b>A handler, and not the cookie's events</b> (D6). An app may assign <c>OnValidatePrincipal</c>, and with
/// <c>options.EventsType</c> it replaces every event, however late Spark assigned its own. Here neither touches the check.
/// </para>
/// <para>
/// ⚠️ <b>Whatever can't be checked is signed out:</b> a cookie without a session id (one from before sessions were kept), a
/// session that isn't found, a store that doesn't answer.
/// </para>
/// <para>
/// ⚠️ <b>A refused cookie is left in the browser.</b> Deleting it would be a <c>Set-Cookie</c> on the answer to a request that
/// may have been sent before the user signed in again, and it would delete the new cookie.
/// </para>
/// </remarks>
internal sealed class SparkCookieAuthenticationHandler(
    IOptionsMonitor<CookieAuthenticationOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    SignInSessionStore sessions,
    IOptions<IdentityOptions> identity)
    : CookieAuthenticationHandler(options, logger, encoder)
{
    /// <summary>The <see cref="AuthenticationProperties"/> item with the session id. Properties survive a rebuilt principal; claims don't.</summary>
    internal const string SessionItem = ".spark.session";

    private static readonly AuthenticateResult Ended = AuthenticateResult.Fail(new SparkSignInEndedException());

    private bool requestTicketRead;
    private AuthenticationTicket? requestTicket;
    // What this request signed in, so a second sign-in or a sign-out in the same request ends it.
    private (string UserId, string SessionId)? started;

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // No cookie, one that can't be read or one that is past its date: the framework says which, without a read here.
        if (RequestTicket() is not { } ticket || ticket.Properties.ExpiresUtc < TimeProvider.GetUtcNow())
            return await base.HandleAuthenticateAsync();

        // Before the framework's part: its security stamp check signs out when it fails, which deletes the browser's cookie.
        // For a session that has ended, that could be a newer cookie than the one this request came with.
        if (SessionOf(ticket) is not { } session)
            return Ended;
        try
        {
            // Not cancelled with the request: a tab that closes while it signs out would take the sign-out with it (T3).
            if (!await sessions.IsActiveAsync(session.UserId, session.SessionId, TimeProvider.GetUtcNow(), LifetimeOf(ticket.Properties)))
                return Ended;
        }
        catch (Exception exception)
        {
            Logger.LogError(exception, "A sign-in session could not be checked, so the request continues as anonymous.");
            return AuthenticateResult.Fail(exception);
        }

        var result = await base.HandleAuthenticateAsync();
        if (result.Succeeded)
            Context.Features.Set<ISparkSignInSessionFeature>(new Feature(sessions, session.UserId, session.SessionId, TimeProvider, LifetimeOf(ticket.Properties)));
        return result;
    }

    protected override async Task HandleSignInAsync(ClaimsPrincipal user, AuthenticationProperties? properties)
    {
        ArgumentNullException.ThrowIfNull(user);
        properties ??= new AuthenticationProperties();

        // Always a new id (D5). Keeping the one the request came with would carry a copy of the old cookie along, past a new
        // password and even into another account.
        var replaced = Current();
        var userId = UserIdOf(user)
            ?? throw new InvalidOperationException("A sign-in needs a principal with a user id: Spark keeps the session under it.");
        var sessionId = await sessions.CreateAsync(
            userId, properties.Items.TryGetValue(SignInMethods.Item, out var startedWith) ? startedWith : null,
            TimeProvider.GetUtcNow(), LifetimeOf(properties), CancellationToken.None);
        properties.Items[SessionItem] = sessionId;
        started = (userId, sessionId);

        await base.HandleSignInAsync(user, properties);

        if (replaced is { } old)
            await sessions.EndAsync(old.UserId, old.SessionId);
    }

    protected override async Task HandleSignOutAsync(AuthenticationProperties? properties)
    {
        // First on the server: when that fails the request fails, and the browser doesn't say "signed out" (D8).
        // The id comes from the cookie itself. Asking for the authentication result here would wait for itself when the
        // framework's stamp check is what signs out (T4).
        if (Current() is { } session)
            await sessions.EndAsync(session.UserId, session.SessionId);
        started = null;

        await base.HandleSignOutAsync(properties);
    }

    private (string UserId, string SessionId)? Current()
        => started ?? (RequestTicket() is { } ticket ? SessionOf(ticket) : null);

    private (string UserId, string SessionId)? SessionOf(AuthenticationTicket ticket)
        => UserIdOf(ticket.Principal) is { } userId
            && ticket.Properties.Items.TryGetValue(SessionItem, out var sessionId)
            && !string.IsNullOrEmpty(sessionId)
                ? (userId, sessionId)
                : null;

    private string? UserIdOf(ClaimsPrincipal principal)
        => principal.FindFirstValue(identity.Value.ClaimsIdentity.UserIdClaimType) is { Length: > 0 } id ? id : null;

    /// <summary>How long a ticket lasts: what it says, and at least what the cookie is set to, which a renewal gives it again.</summary>
    private TimeSpan LifetimeOf(AuthenticationProperties properties)
        => properties is { IssuedUtc: { } issued, ExpiresUtc: { } expires } && expires - issued > Options.ExpireTimeSpan
            ? expires - issued
            : Options.ExpireTimeSpan;

    /// <summary>The ticket in the request's cookie, read as the framework reads it.</summary>
    private AuthenticationTicket? RequestTicket()
    {
        if (requestTicketRead)
            return requestTicket;
        requestTicketRead = true;

        var cookie = Options.CookieManager.GetRequestCookie(Context, Options.Cookie.Name!);
        if (!string.IsNullOrEmpty(cookie))
            requestTicket = Options.TicketDataFormat.Unprotect(cookie, TlsTokenBinding());
        return requestTicket;
    }

    private string? TlsTokenBinding()
    {
#pragma warning disable ASPDEPR010 // Obsolete, and still what the framework binds the ticket with.
        var binding = Context.Features.Get<ITlsTokenBindingFeature>()?.GetProvidedTokenBindingId();
#pragma warning restore ASPDEPR010
        return binding is null ? null : Convert.ToBase64String(binding);
    }

    private sealed class Feature(SignInSessionStore sessions, string userId, string sessionId, TimeProvider time, TimeSpan lifetime) : ISparkSignInSessionFeature
    {
        public string SessionId { get; } = SignInSessionIds.For(userId, sessionId).Value;

        public Task<bool> IsActiveAsync(CancellationToken cancellationToken)
            => sessions.IsActiveAsync(userId, sessionId, time.GetUtcNow(), lifetime).WaitAsync(cancellationToken);
    }

    /// <summary>Puts this handler behind the application scheme, which <c>AddIdentityApiEndpoints</c> registered with the framework's.</summary>
    internal static void Register(IServiceCollection services)
    {
        services.AddTransient<SparkCookieAuthenticationHandler>();
        services.PostConfigure<AuthenticationOptions>(authentication =>
        {
            if (authentication.SchemeMap.TryGetValue(IdentityConstants.ApplicationScheme, out var scheme)
                && scheme.HandlerType == typeof(CookieAuthenticationHandler))
            {
                scheme.HandlerType = typeof(SparkCookieAuthenticationHandler);
            }
        });
    }

    /// <summary>
    /// Refuses to start when something else handles the sign-in cookie, or keeps its ticket elsewhere: signing out would
    /// then end nothing, and nobody would notice.
    /// </summary>
    internal static void Guard(IServiceProvider services)
    {
        if (services.GetService<IAuthenticationSchemeProvider>()?.GetSchemeAsync(IdentityConstants.ApplicationScheme).GetAwaiter().GetResult() is not { } scheme)
            return;
        if (scheme.HandlerType != typeof(SparkCookieAuthenticationHandler))
            throw new InvalidOperationException(
                $"The sign-in cookie ('{scheme.Name}') is handled by {scheme.HandlerType.Name} instead of Spark's own handler, so signing out "
                + "would not end the session on the server. Configure the cookie with services.ConfigureApplicationCookie(...), whose events are free to use.");
        if (services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>().Get(scheme.Name).SessionStore is not null)
            throw new InvalidOperationException(
                "CookieAuthenticationOptions.SessionStore is set on the sign-in cookie. Spark keeps the sign-in sessions itself and reads the session from "
                + "the cookie, so every request would be anonymous. Remove the SessionStore.");
    }
}

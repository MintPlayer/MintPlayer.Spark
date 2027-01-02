using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Agents;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Moderation;

namespace MintPlayer.Spark.Tests.Authorization.Extensions;

/// <summary>
/// Sign-in sessions on the server (#919, <c>docs/sign_in_sessions_PRD.md</c>): what ends them, and for what a session alone
/// isn't enough. Each test replays cookies, as somebody with a copy would.
/// </summary>
public class SignInSessionTests : SparkTestDriver
{
    private readonly MoClock clock = new() { Now = DateTimeOffset.UtcNow };

    private Task<AccountTestHost> StartAsync(Action<SparkAuthenticationOptions>? configure = null, Action<IServiceCollection>? services = null)
        => AccountTestHost.StartAsync(Database,
            configure: o =>
            {
                o.ExternalLoginLinking = SparkExternalLoginLinking.WhenSignedIn;
                o.EmailChange = SparkEmailChange.Enabled;
                configure?.Invoke(o);
            },
            services: s =>
            {
                s.RemoveAll<TimeProvider>();
                s.AddSingleton<TimeProvider>(clock);
                s.Configure<SecurityStampValidatorOptions>(o => o.TimeProvider = clock);
                s.PostConfigureAll<CookieAuthenticationOptions>(o => o.TimeProvider = clock);
                services?.Invoke(s);
            },
            endpoints: e =>
            {
                e.MapGet("/whoami", (HttpContext c) => c.User.Identity?.IsAuthenticated == true ? c.User.Identity.Name : "-");
                e.MapGet("/how", (HttpContext c) => string.Join(' ', c.User.FindAll(x => x.Type is "amr" or ClaimTypes.AuthenticationMethod).Select(x => x.Value)));
                // What the callback of an external login does, without a provider.
                e.MapGet("/sign-in", async (string id, string provider, UserManager<SparkUser> users, SignInManager<SparkUser> signIn) =>
                    await signIn.SignInAsync((await users.FindByIdAsync(id))!, isPersistent: true, provider));
            });

    private static async Task<string> GetAsync(HttpClient client, string cookie, string url = "/whoami")
        => await (await AccountTestHost.SendAsync(client, HttpMethod.Get, url, cookie)).Content.ReadAsStringAsync();

    private static Task<HttpResponseMessage> PostAsync(HttpClient client, string url, string cookie, object? body = null)
        => AccountTestHost.SendAsync(client, HttpMethod.Post, url, cookie, body);

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response)
        => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;

    private async Task<(SparkUser User, string One, string Two)> TwoDevicesAsync(AccountTestHost host, HttpClient client, string name)
    {
        var user = await host.CreateUserAsync(name, name + "@example.com");
        await host.WaitForConsistencyAsync();
        return (user, await host.CookieSignInAsync(client, name + "@example.com"), await host.CookieSignInAsync(client, name + "@example.com"));
    }

    [Fact]
    public async Task Signing_out_ends_the_session_of_a_copied_cookie_and_no_other()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, two) = await TwoDevicesAsync(host, client, "ann");
        (await GetAsync(client, one)).Should().Be("ann");

        (await PostAsync(client, "/spark/auth/logout", one)).EnsureSuccessStatusCode();

        (await GetAsync(client, one)).Should().Be("-");
        (await GetAsync(client, two)).Should().Be("ann");
    }

    [Fact]
    public async Task Signing_in_as_somebody_else_over_it_ends_the_session()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, _) = await TwoDevicesAsync(host, client, "ann");
        await host.CreateUserAsync("bob", "bob@example.com");
        await host.WaitForConsistencyAsync();

        var response = await PostAsync(client, "/spark/auth/login?useCookies=true", one, new { email = "bob@example.com", password = AccountTestHost.Password });

        (await GetAsync(client, one)).Should().Be("-");
        (await GetAsync(client, AccountTestHost.CookieHeader(response))).Should().Be("bob");
    }

    [Fact]
    public async Task A_new_password_ends_every_session_and_signs_this_device_in_again()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, two) = await TwoDevicesAsync(host, client, "ann");

        var changed = await PostAsync(client, "/spark/auth/manage/password", one, new { currentPassword = AccountTestHost.Password, newPassword = "Another-password-2" });

        changed.EnsureSuccessStatusCode();
        (await GetAsync(client, one)).Should().Be("-", "a copy from before the new password");
        (await GetAsync(client, two)).Should().Be("-");
        (await GetAsync(client, AccountTestHost.CookieHeader(changed))).Should().Be("ann");
    }

    [Fact]
    public async Task Two_factors_on_ends_the_other_sessions_and_opening_the_page_ends_none()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, two) = await TwoDevicesAsync(host, client, "ann");

        var key = (await JsonAsync(await PostAsync(client, "/spark/auth/manage/2fa", one, new { }))).GetProperty("sharedKey").GetString()!;
        (await GetAsync(client, two)).Should().Be("ann", "making the first key changes nothing yet");
        var enabled = await PostAsync(client, "/spark/auth/manage/2fa", one, new { enable = true, twoFactorCode = AccountTestHost.Totp(key) });

        enabled.EnsureSuccessStatusCode();
        (await GetAsync(client, one)).Should().Be("-");
        (await GetAsync(client, two)).Should().Be("-");
        (await GetAsync(client, AccountTestHost.CookieHeader(enabled))).Should().Be("ann");
    }

    [Fact]
    public async Task A_stamp_changed_by_an_apps_own_code_and_a_deleted_account_end_every_session()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (ann, one, _) = await TwoDevicesAsync(host, client, "ann");
        var (bob, other, _) = await TwoDevicesAsync(host, client, "bob");

        await host.WithScopeAsync(async sp =>
        {
            var users = sp.GetRequiredService<UserManager<SparkUser>>();
            await users.UpdateSecurityStampAsync((await users.FindByIdAsync(ann.Id!))!);
            return await users.DeleteAsync((await users.FindByIdAsync(bob.Id!))!);
        });

        (await GetAsync(client, one)).Should().Be("-");
        (await GetAsync(client, other)).Should().Be("-");
    }

    [Fact]
    public async Task Unlinking_ends_what_that_login_started_and_disconnects_the_agents()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (ann, one, two) = await TwoDevicesAsync(host, client, "ann");
        await host.WithScopeAsync(async sp =>
        {
            var users = sp.GetRequiredService<UserManager<SparkUser>>();
            await users.AddLoginAsync((await users.FindByIdAsync(ann.Id!))!, new("GitHub", "1", "GitHub"));
            return await users.AddLoginAsync((await users.FindByIdAsync(ann.Id!))!, new("Google", "2", "Google"));
        });
        string? stamp;
        using (var session = host.OpenSession())
        {
            stamp = (await session.LoadAsync<SparkUser>(ann.Id!))!.SecurityStamp;
            await session.StoreAsync(new AgentGrant { Id = AgentGrantIds.PersonalAccessToken(ann.Id!, "t1"), UserId = ann.Id!, SecurityStamp = stamp });
            await session.SaveChangesAsync();
        }
        async Task<string> SignInAsync(string provider)
            => AccountTestHost.CookieHeader(await client.GetAsync($"/sign-in?id={Uri.EscapeDataString(ann.Id!)}&provider={provider}"));
        var (gitHub, google) = (await SignInAsync("GitHub"), await SignInAsync("Google"));
        (await GetAsync(client, gitHub)).Should().Be("ann");

        var unlinked = await PostAsync(client, "/spark/auth/external-logins/unlink?provider=GitHub&providerKey=1", one);

        unlinked.EnsureSuccessStatusCode();
        (await GetAsync(client, gitHub)).Should().Be("-");
        (await GetAsync(client, google)).Should().Be("ann");
        (await GetAsync(client, two)).Should().Be("ann");
        (await GetAsync(client, AccountTestHost.CookieHeader(unlinked))).Should().Be("ann");
        using var check = host.OpenSession();
        (await check.LoadAsync<SparkUser>(ann.Id!))!.SecurityStamp.Should().Be(stamp);
        (await check.LoadAsync<AgentGrant>(AgentGrantIds.PersonalAccessToken(ann.Id!, "t1").Value))!.SecurityStamp.Should().NotBe(stamp);
    }

    [Fact]
    public async Task A_failed_stamp_check_ends_the_session()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (ann, one, _) = await TwoDevicesAsync(host, client, "ann");
        // Past Spark's store, as another program would write it.
        using (var session = host.OpenSession())
        {
            (await session.LoadAsync<SparkUser>(ann.Id!))!.SecurityStamp = "changed";
            await session.SaveChangesAsync();
        }

        clock.Advance(TimeSpan.FromMinutes(31));
        (await GetAsync(client, one).WaitAsync(TimeSpan.FromSeconds(30))).Should().Be("-");
        clock.Advance(TimeSpan.FromMinutes(-31));

        (await GetAsync(client, one)).Should().Be("-", "the session is gone, and not only refused once");
    }

    [Fact]
    public async Task A_session_in_use_is_kept_past_its_first_end_date_and_an_unused_one_is_not()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, two) = await TwoDevicesAsync(host, client, "ann");

        for (var day = 0; day < 60; day += 10)
        {
            clock.Advance(TimeSpan.FromDays(10));
            var response = await AccountTestHost.SendAsync(client, HttpMethod.Get, "/whoami", one);
            (await response.Content.ReadAsStringAsync()).Should().Be("ann", $"it was used 10 days before day {day + 10}");
            if (AccountTestHost.CookieHeader(response) is { Length: > 0 } renewed)
                one = renewed;
        }

        (await GetAsync(client, two)).Should().Be("-");
    }

    /// <summary>A cookie from before sessions were kept, or one whose record somebody removed.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("0000000000000000000000000000000000000000000000000000000000000000")]
    public async Task A_cookie_without_a_session_that_exists_is_anonymous(string? sessionId)
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (ann, _, _) = await TwoDevicesAsync(host, client, "ann");
        var options = host.Host.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>().Get(IdentityConstants.ApplicationScheme);
        var properties = new AuthenticationProperties { IssuedUtc = clock.Now, ExpiresUtc = clock.Now.AddDays(1) };
        if (sessionId is not null)
            properties.Items[SparkCookieAuthenticationHandler.SessionItem] = sessionId;
        var identity = new ClaimsIdentity([new(ClaimTypes.NameIdentifier, ann.Id!), new(ClaimTypes.Name, "ann")], IdentityConstants.ApplicationScheme);

        var cookie = options.TicketDataFormat.Protect(new AuthenticationTicket(new(identity), properties, IdentityConstants.ApplicationScheme));

        (await GetAsync(client, $"{options.Cookie.Name}={cookie}")).Should().Be("-");
    }

    private sealed class OwnEvents : CookieAuthenticationEvents;

    [Fact]
    public async Task An_app_that_replaces_the_cookies_events_is_still_checked()
    {
        await using var host = await StartAsync(services: s =>
        {
            s.AddScoped<OwnEvents>();
            s.PostConfigureAll<CookieAuthenticationOptions>(o => o.EventsType = typeof(OwnEvents));
        });
        using var client = host.Client();
        var (_, one, _) = await TwoDevicesAsync(host, client, "ann");

        await PostAsync(client, "/spark/auth/logout", one);

        (await GetAsync(client, one)).Should().Be("-");
    }

    [Fact]
    public async Task Another_handler_for_the_sign_in_cookie_stops_the_start()
    {
        var act = async () => await StartAsync(services: s => s.PostConfigure<AuthenticationOptions>(o =>
            o.SchemeMap[IdentityConstants.ApplicationScheme].HandlerType = typeof(CookieAuthenticationHandler)));

        (await act.Should().ThrowAsync<InvalidOperationException>()).Which.Message.Should().Contain("signing out");
    }

    [Fact]
    public async Task How_somebody_signed_in_survives_the_stamp_check()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (ann, one, _) = await TwoDevicesAsync(host, client, "ann");
        var external = AccountTestHost.CookieHeader(await client.GetAsync($"/sign-in?id={Uri.EscapeDataString(ann.Id!)}&provider=GitHub"));

        clock.Advance(TimeSpan.FromMinutes(31));

        (await GetAsync(client, one, "/how")).Should().Be("pwd");
        (await GetAsync(client, external, "/how")).Should().Be("GitHub");
    }

    // ---- bearer tokens (D18) --------------------------------------------------------------------------------

    [Fact]
    public async Task A_login_without_a_cookie_is_refused_with_a_reason_unless_tokens_are_on()
    {
        var body = new { email = "ann@example.com", password = AccountTestHost.Password };
        await using (var off = await StartAsync())
        {
            await off.CreateUserAsync("ann", "ann@example.com");
            await off.WaitForConsistencyAsync();
            using var client = off.Client();
            var refused = await client.PostAsJsonAsync("/spark/auth/login", body);
            refused.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            (await refused.Content.ReadAsStringAsync()).Should().Contain("useCookies").And.NotContain("accessToken");
            (await client.PostAsJsonAsync("/spark/auth/refresh", new { refreshToken = "x" })).StatusCode.Should().Be(HttpStatusCode.NotFound);
        }

        await using var on = await StartAsync(o => o.BearerTokens = true);
        using var withTokens = on.Client();
        var tokens = await JsonAsync(await withTokens.PostAsJsonAsync("/spark/auth/login", body));
        var who = await AccountTestHost.SendAsync(withTokens, HttpMethod.Get, "/whoami", bearer: tokens.GetProperty("accessToken").GetString());
        (await who.Content.ReadAsStringAsync()).Should().Be("ann");
        (await withTokens.PostAsJsonAsync("/spark/auth/refresh", new { refreshToken = tokens.GetProperty("refreshToken").GetString() }))
            .StatusCode.Should().Be(HttpStatusCode.OK);
    }

    /// <summary>D19: none of this repository's apps hands them out.</summary>
    [Fact]
    public void No_app_turns_bearer_tokens_on()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(root.FullName, "MintPlayer.Spark.slnx")))
            root = root.Parent ?? throw new InvalidOperationException("The repository was not found above the test's output.");

        var programs = Directory.GetDirectories(Path.Combine(root.FullName, "apps"))
            .Select(app => Path.Combine(app, Path.GetFileName(app), "Program.cs")).Where(File.Exists).ToArray();

        programs.Should().HaveCountGreaterThan(8);
        programs.Where(p => File.ReadAllText(p).Contains(nameof(SparkAuthenticationOptions.BearerTokens))).Should().BeEmpty();
    }

    // ---- the proof (D14 to D16) -----------------------------------------------------------------------------

    public static TheoryData<string, string, string> AccountChanges => new()
    {
        { "POST", "/spark/auth/manage/info", """{"newEmail":"new@example.com"}""" },
        { "POST", "/spark/auth/manage/2fa", """{"enable":false}""" },
        { "POST", "/spark/auth/manage/2fa", """{"resetSharedKey":true}""" },
        { "POST", "/spark/auth/manage/2fa", """{"resetRecoveryCodes":true}""" },
        { "GET", "/spark/auth/manage/2fa/authenticator-uri", "" },
    };

    [Theory]
    [MemberData(nameof(AccountChanges))]
    public async Task What_gives_lasting_access_needs_a_proof_of_at_most_15_minutes_ago(string method, string url, string json)
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, _) = await TwoDevicesAsync(host, client, "ann");
        await PostAsync(client, "/spark/auth/manage/2fa", one, new { });
        Task<HttpResponseMessage> AskAsync(string cookie)
            => AccountTestHost.SendAsync(client, new HttpMethod(method), url, cookie, json.Length == 0 ? null : JsonDocument.Parse(json).RootElement);

        clock.Advance(TimeSpan.FromMinutes(16));
        var refused = await AskAsync(one);
        refused.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await refused.Content.ReadAsStringAsync()).Should().Contain("reauthentication_required");

        var proven = await PostAsync(client, "/spark/auth/manage/reauthenticate", one, new { password = AccountTestHost.Password });
        proven.EnsureSuccessStatusCode();
        (await GetAsync(client, one)).Should().Be("-", "the proof makes a new session, so a copy has no part in it");
        clock.Advance(TimeSpan.FromMinutes(14));
        (await AskAsync(AccountTestHost.CookieHeader(proven))).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Without_proof_the_state_of_two_factors_comes_without_the_key_and_without_making_one()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (ann, one, _) = await TwoDevicesAsync(host, client, "ann");
        clock.Advance(TimeSpan.FromMinutes(16));

        var state = await JsonAsync(await PostAsync(client, "/spark/auth/manage/2fa", one, new { }));

        state.GetProperty("sharedKey").GetString().Should().BeEmpty();
        state.GetProperty("isTwoFactorEnabled").GetBoolean().Should().BeFalse();
        (await host.WithScopeAsync(async sp =>
        {
            var users = sp.GetRequiredService<UserManager<SparkUser>>();
            return await users.GetAuthenticatorKeyAsync((await users.FindByIdAsync(ann.Id!))!);
        })).Should().BeNull();
    }

    [Fact]
    public async Task A_wrong_proof_is_refused_keeps_the_session_and_counts_for_the_lockout()
    {
        await using var host = await StartAsync();
        using var client = host.Client();
        var (_, one, _) = await TwoDevicesAsync(host, client, "ann");
        async Task<string> ProveAsync(object body)
        {
            var response = await PostAsync(client, "/spark/auth/manage/reauthenticate", one, body);
            response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            return (await JsonAsync(response)).GetProperty("error").GetString()!;
        }

        (await ProveAsync(new { })).Should().Be("reauthentication_failed");
        (await ProveAsync(new { credentialJson = "{}" })).Should().Be("reauthentication_failed");
        for (var attempt = 0; attempt < 4; attempt++)
            (await ProveAsync(new { password = "wrong" })).Should().Be("reauthentication_failed");
        (await ProveAsync(new { password = "wrong" })).Should().Be("locked_out");
        (await ProveAsync(new { password = AccountTestHost.Password })).Should().Be("locked_out");
        (await GetAsync(client, one)).Should().Be("ann");
    }

    [Fact]
    public async Task A_passkey_proves_only_when_it_is_the_users_own_and_the_device_verified_the_person()
    {
        PasskeyAssertionResult<SparkUser>? assertion = null;
        await using var host = await StartAsync(o => o.Passkeys = SparkPasskeys.Enabled,
            s => s.Replace(ServiceDescriptor.Scoped<IPasskeyHandler<SparkUser>>(_ => new Passkeys(() => assertion!))));
        using var client = host.Client();
        var (ann, one, _) = await TwoDevicesAsync(host, client, "ann");
        var bob = await host.CreateUserAsync("bob", "bob@example.com");
        static UserPasskeyInfo Passkey(bool verified) => new([1, 2, 3], [7], DateTimeOffset.UtcNow, 1, [], verified, false, false, [3], [4]);

        // The framework keeps the ceremony in a cookie, which the browser sends back.
        async Task<HttpStatusCode> ProveAsync(SparkUser user, bool verified)
        {
            assertion = PasskeyAssertionResult.Success(Passkey(verified), user);
            var started = await PostAsync(client, "/spark/auth/manage/reauthenticate/passkey-options", one);
            started.EnsureSuccessStatusCode();
            var response = await PostAsync(client, "/spark/auth/manage/reauthenticate", one + "; " + AccountTestHost.CookieHeader(started), new { credentialJson = "{}" });
            return response.StatusCode;
        }

        (await ProveAsync(bob, verified: true)).Should().Be(HttpStatusCode.BadRequest);
        (await ProveAsync(ann, verified: false)).Should().Be(HttpStatusCode.BadRequest);
        (await ProveAsync(ann, verified: true)).Should().Be(HttpStatusCode.OK);
    }

    private sealed class Passkeys(Func<PasskeyAssertionResult<SparkUser>> assertion) : IPasskeyHandler<SparkUser>
    {
        public Task<PasskeyCreationOptionsResult> MakeCreationOptionsAsync(PasskeyUserEntity userEntity, HttpContext httpContext) => throw new NotSupportedException();
        public Task<PasskeyAttestationResult> PerformAttestationAsync(PasskeyAttestationContext context) => throw new NotSupportedException();
        public Task<PasskeyRequestOptionsResult> MakeRequestOptionsAsync(SparkUser? user, HttpContext httpContext)
            => Task.FromResult(new PasskeyRequestOptionsResult { RequestOptionsJson = "{}", AssertionState = "state" });
        public Task<PasskeyAssertionResult<SparkUser>> PerformAssertionAsync(PasskeyAssertionContext context) => Task.FromResult(assertion());
    }
}

using MintPlayer.Spark.Abstractions.Storage;
using CodeCoverage.Controllers;
using CodeCoverage.MergeQueue;
using CodeCoverage.Services;
using CodeCoverage.Tests.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using CodeCoverage.Tests;
using Xunit;
using CodeCoverage.Forge;

namespace CodeCoverage.Tests.Controllers;

/// <summary>
/// The reauth flag travels as a field on a 200 response — never as a status
/// code, because the SPA's auth interceptor hijacks 401s into /login.
/// </summary>
public class MeControllerTests : CoverageTest
{

    private MeController CreateController(ISparkSession session, GitHubVisibility visibility)
    {
        var services = new ServiceCollection();
        AddAppSession(services, session);
        services.AddSingleton<IGitHubAccessService>(new ScriptedAccessService(visibility));
        var scriptedForge = ScriptedForge.From(visibility);
        services.AddSingleton<IForgeIntegration>(scriptedForge);
        services.AddSingleton<IForgeIntegrationResolver>(scriptedForge);
        services.AddSingleton(GitHubAuthTestFakes.TestConfiguration());
        services.AddSingleton<IWebHostEnvironment>(new FakeWebHostEnvironment());
        // The real aggregation, not a stub: it is shared with the Custom.MyAccounts
        // Spark query, and these tests are about what that aggregation reports —
        // stubbing it would leave the reauth flag asserted against nothing.
        services.AddScoped<IMyAccountsService, MyAccountsService>();
        // The controller also delivers the ruleset notices (#714); these tests never reach that action.
        services.AddSingleton<IRulesetNoticeBell, UnusedRulesetNoticeBell>();
        services.AddScoped<MeController>();
        return services.BuildServiceProvider().GetRequiredService<MeController>();
    }

    private sealed class UnusedRulesetNoticeBell : IRulesetNoticeBell
    {
        public Task<int> DeliverAsync(CancellationToken cancellationToken = default)
            => throw new InvalidOperationException("The accounts tests never deliver ruleset notices.");
    }

    private static MeController.AccountsResponse Body(ActionResult<MeController.AccountsResponse> result)
        => (MeController.AccountsResponse)((OkObjectResult)result.Result!).Value!;

    [Fact]
    public async Task Reauth_required_visibility_sets_the_flag_and_still_lists_the_degraded_account()
    {
        var store = Store;
        using var session = store.OpenSession();
        var controller = CreateController(session, new(["pieterjan"], GitHubTokenState.ReauthRequired));

        var response = Body(await controller.GetAccounts(CancellationToken.None));

        response.ReauthRequired.Should().BeTrue();
        response.Accounts.Should().ContainSingle().Which.Login.Should().Be("pieterjan");
    }

    [Fact]
    public async Task Healthy_visibility_reports_no_reauth()
    {
        var store = Store;
        using var session = store.OpenSession();
        var controller = CreateController(session, new(["pieterjan"], GitHubTokenState.Ok));

        var response = Body(await controller.GetAccounts(CancellationToken.None));

        response.ReauthRequired.Should().BeFalse();
    }

    [Fact]
    public async Task Unavailable_is_not_reauth__transient_failure_must_not_summon_the_reconnect_banner()
    {
        var store = Store;
        using var session = store.OpenSession();
        var controller = CreateController(session, new(["pieterjan"], GitHubTokenState.Unavailable));

        var response = Body(await controller.GetAccounts(CancellationToken.None));

        response.ReauthRequired.Should().BeFalse();
    }
}

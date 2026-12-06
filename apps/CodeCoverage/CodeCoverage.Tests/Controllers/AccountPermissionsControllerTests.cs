using CodeCoverage.Controllers;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Tests.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;
using Xunit;

namespace CodeCoverage.Tests.Controllers;

/// <summary>
/// What the Account page's "accept the new permissions" notice reads (merge-queue PRD O17, D78): 200 only when
/// something waits for acceptance; 204 when nothing does, or when nothing can be said; 404 for an account the
/// viewer does not manage. Which permissions count as pending is <see cref="GitHubInstallationPermissionsTests"/>'s
/// subject.
/// </summary>
public class AccountPermissionsControllerTests : CoverageRavenTest
{
    protected override bool DeployIndexes => true;

    private const string Owner = "acme";
    private const string InstallationPage = "https://github.com/organizations/acme/settings/installations/42";

    /// <summary>The installation's permissions, answering whatever the test says (App gaps included, §0 D95).</summary>
    private sealed class FixedPermissions(PendingInstallationPermissions? answer, ForgeAppGaps? gaps = null) : IForgeInstallationPermissions
    {
        public EForgeProvider Provider => EForgeProvider.GitHub;

        public Task<PendingInstallationPermissions?> GetPendingAsync(Account account, CancellationToken cancellationToken = default)
            => Task.FromResult(answer);

        public Task<ForgeAppGaps?> GetAppGapsAsync(EMergeQueueAppNeed needs, CancellationToken cancellationToken = default)
            => Task.FromResult(gaps);
    }

    private static AccountPermissionsController Controller(
        IAsyncDocumentSession session, PendingInstallationPermissions? answer, string viewerManages = Owner, ForgeAppGaps? gaps = null)
    {
        var forge = new ScriptedDiffService();
        forge.Owners.Add(new ForgeOwner(EForgeProvider.GitHub, viewerManages));

        var services = new ServiceCollection();
        services.AddCoverageSession(session);
        services.AddSingleton<IForgeIntegrationResolver>(forge);
        services.AddSingleton<IForgeInstallationPermissions>(new FixedPermissions(answer, gaps));
        services.AddScoped<CodeCoverage.Services.ISparkVisibility, CodeCoverage.Services.SparkVisibility>();
        services.AddScoped<AccountPermissionsController>();
        return services.BuildServiceProvider().GetRequiredService<AccountPermissionsController>();
    }

    private async Task<IDocumentStore> SeededStoreAsync(bool dependencyUpdates = false)
    {
        var store = GetDocumentStore();
        using (var seed = store.OpenAsyncSession())
        {
            await seed.StoreAsync(
                new Account { GitHubId = 1, Login = Owner, Type = "Organization", InstallationId = 42, DependencyUpdates = dependencyUpdates },
                Account.DocumentId(EForgeProvider.GitHub, 1));
            await seed.SaveChangesAsync();
        }

        WaitForIndexing(store);
        return store;
    }

    /// <summary>
    /// Nothing pending is the steady state of every installation that accepted its permissions, so it answers
    /// as "nothing to say" does: no body. The notice hides on either, and on an empty list too.
    /// </summary>
    [Theory]
    [InlineData(true)]  // the installation answered, and nothing waits for acceptance
    [InlineData(false)] // nothing can be said: no installation, or the forge unreachable
    public async Task Nothing_pending_answers_no_content(bool installationAnswered)
    {
        using var store = await SeededStoreAsync();
        using var session = store.OpenAsyncSession();
        var answer = installationAnswered ? new PendingInstallationPermissions(InstallationPage, []) : null;

        var result = await Controller(session, answer).Get("github", Owner, default);

        result.Result.Should().BeOfType<NoContentResult>();
    }

    [Fact]
    public async Task Pending_permissions_answer_ok_with_the_installations_page()
    {
        using var store = await SeededStoreAsync();
        using var session = store.OpenAsyncSession();
        var pending = new PendingInstallationPermissions(InstallationPage, [new PendingPermission("actions", "Actions", "write", "read")]);

        var result = await Controller(session, pending).Get("github", Owner, default);

        result.Result.Should().BeOfType<OkObjectResult>().Which.Value.Should().BeSameAs(pending);
    }

    /// <summary>
    /// §0 D95: nothing to accept, but the App itself lacks what the merge queue needs. The notice must still show,
    /// pointing at the App's settings page; it was this case that left the production App without <c>actions</c> unseen.
    /// </summary>
    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task What_the_app_itself_lacks_answers_ok_with_nothing_pending(bool permissionMissing, bool eventMissing)
    {
        using var store = await SeededStoreAsync();
        using var session = store.OpenAsyncSession();
        var answer = new PendingInstallationPermissions(InstallationPage, [])
        {
            MissingFromApp = permissionMissing ? [new PendingPermission("actions", "Actions", "write", null)] : [],
            MissingEvents = eventMissing ? ["workflow_run"] : [],
            AppSettingsUrl = "https://github.com/organizations/acme/settings/apps/coverage/permissions",
        };

        var result = await Controller(session, answer).Get("github", Owner, default);

        result.Result.Should().BeOfType<OkObjectResult>().Which.Value.Should().BeSameAs(answer);
    }

    [Fact]
    public async Task Nothing_pending_and_nothing_missing_from_the_app_answers_no_content()
    {
        using var store = await SeededStoreAsync();
        using var session = store.OpenAsyncSession();
        var answer = new PendingInstallationPermissions(InstallationPage, [], [], [], "https://github.com/settings/apps/coverage/permissions");

        var result = await Controller(session, answer).Get("github", Owner, default);

        result.Result.Should().BeOfType<NoContentResult>();
    }

    /// <summary>D-N4: an account with dependency updates on also hears what the App lacks for them; one without is not asked.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Dependency_update_gaps_are_added_only_for_an_account_that_turned_them_on(bool enabled)
    {
        using var store = await SeededStoreAsync(dependencyUpdates: enabled);
        using var session = store.OpenAsyncSession();
        var answer = new PendingInstallationPermissions(InstallationPage, []);
        var gaps = new ForgeAppGaps("https://github.com/organizations/acme/settings/apps/coverage/permissions",
            [new PendingPermission("vulnerability_alerts", "Dependabot alerts", "read", null)], ["dependabot_alert"]);

        var result = await Controller(session, answer, gaps: gaps).Get("github", Owner, default);

        if (!enabled)
        {
            result.Result.Should().BeOfType<NoContentResult>();
            return;
        }
        var body = result.Result.Should().BeOfType<OkObjectResult>().Which.Value.Should().BeOfType<PendingInstallationPermissions>().Which;
        body.MissingFromApp.Select(p => p.DisplayName).Should().Equal(["Dependabot alerts"]);
        body.MissingEvents.Should().Equal(["dependabot_alert"]);
        body.AppSettingsUrl.Should().Be(gaps.SettingsUrl);
    }

    /// <summary>The answer for an account that does not exist, so the endpoint confirms nothing to a non-manager.</summary>
    [Fact]
    public async Task An_account_the_viewer_does_not_manage_is_not_found()
    {
        using var store = await SeededStoreAsync();
        using var session = store.OpenAsyncSession();
        var pending = new PendingInstallationPermissions(InstallationPage, [new PendingPermission("actions", "Actions", "write", "read")]);

        var result = await Controller(session, pending, viewerManages: "someone-else").Get("github", Owner, default);

        result.Result.Should().BeOfType<NotFoundResult>();
    }
}

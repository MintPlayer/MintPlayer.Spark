using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Octokit;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;
using Xunit;
using Account = CodeCoverage.Entities.Account;
using Repository = CodeCoverage.Entities.Repository;

namespace CodeCoverage.Tests.Services;

/// <summary>
/// The reconciler is what makes the system self-healing — and what could break it worst.
/// <para>
/// Its central inference is "ours, but absent from what the installation returned, therefore we
/// lost access". That is correct only when the list is trustworthy. If a transient failure were
/// read as absence, one sweep would disconnect every repository of every account and the site would
/// go blank; so the classification of "the installation is gone" versus "GitHub could not answer"
/// is tested before the happy path, in both directions.
/// </para>
/// </summary>
public class GitHubStateReconcilerTests : CoverageRavenTest
{
    protected override bool DeployIndexes => true;

    private const long AccountId = 42;
    private const long InstallationId = 7;
    private const long KeptRepoId = 100;
    private const long GoneRepoId = 200;

    /// <summary>A stand-in installation: either it answers with a list, or it throws what GitHub would.</summary>
    private sealed class FakeInstallationRepositories : IInstallationRepositories
    {
        public List<InstallationRepository> Repositories { get; init; } = [];
        public Exception? Throws { get; init; }

        public Task<IReadOnlyList<InstallationRepository>> ListAsync(
            long installationId, int max, CancellationToken cancellationToken = default)
            => Throws is not null
                ? Task.FromException<IReadOnlyList<InstallationRepository>>(Throws)
                : Task.FromResult<IReadOnlyList<InstallationRepository>>(Repositories);
    }

    /// <summary>
    /// A stand-in board source that reports no boards.
    /// </summary>
    /// <remarks>
    /// Present so these tests keep testing <em>repository</em> reconciliation. Board reconciliation
    /// was added to the same service later, and its dependency has to be resolvable or every test
    /// here fails on construction rather than on its own assertion — which is exactly what
    /// happened: six tests reported "Exception type was not an exact match" while the real error
    /// was an unresolved <c>IInstallationProjects</c>, two layers down in the inner exception.
    /// <para>
    /// Empty rather than a substitute that throws, deliberately. The reconciler catches board
    /// failures so that a board problem cannot undo repository reconciliation, so a throwing fake
    /// would be silently swallowed here and prove nothing; answering "no boards" keeps these tests
    /// about the thing they assert. The board paths have their own tests.
    /// </para>
    /// </remarks>
    private sealed class NoInstallationProjects : IInstallationProjects
    {
        public Task<IReadOnlyList<InstallationProject>> ListAsync(
            long installationId, string ownerLogin, bool ownerIsOrganization, int max,
            CancellationToken cancellationToken = default)
            => Task.FromResult<IReadOnlyList<InstallationProject>>([]);

        public Task<ProjectStatusField> GetStatusFieldAsync(
            long installationId, string projectNodeId, CancellationToken cancellationToken = default)
            => Task.FromResult(new ProjectStatusField(string.Empty, []));
    }

    private static GitHubStateReconciler CreateReconciler(IAsyncDocumentSession session, IInstallationRepositories github)
    {
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.None));
        services.AddCoverageSession(session);
        services.AddSingleton(github);
        services.AddSingleton<IInstallationProjects>(new NoInstallationProjects());
        services.AddSingleton<CodeCoverage.Services.IGitHubIndexQueries, CodeCoverage.Services.GitHubIndexQueries>();
        services.AddScoped<GitHubStateReconciler>();
        return services.BuildServiceProvider().GetRequiredService<GitHubStateReconciler>();
    }

    private static InstallationRepository Live(long id, string fullName)
        => new(id, fullName.Split('/')[1], fullName, fullName.Split('/')[0], false, "master", false);

    private static async Task<Account> SeedAsync(IAsyncDocumentSession session)
    {
        var account = new Account
        {
            GitHubId = AccountId,
            Login = "acme",
            Type = "Organization",
            InstallationId = InstallationId,
        };
        await session.StoreAsync(account, Account.DocumentId(EForgeProvider.GitHub, AccountId));

        foreach (var (id, name) in new[] { (KeptRepoId, "kept"), (GoneRepoId, "gone") })
        {
            await session.StoreAsync(new Repository
            {
                GitHubId = id,
                Account = Account.DocumentId(EForgeProvider.GitHub, AccountId),
                Name = name,
                FullName = $"acme/{name}",
                OwnerLogin = "acme",
            }, Repository.DocumentId(EForgeProvider.GitHub, id));
        }

        await session.SaveChangesAsync();
        return account;
    }

    private async Task<(IDocumentStore Store, IAsyncDocumentSession Session, Account Account)> ArrangeAsync()
    {
        var store = GetDocumentStore();
        var session = store.OpenAsyncSession();
        var account = await SeedAsync(session);
        WaitForIndexing(store);
        return (store, session, account);
    }

    [Fact]
    public async Task A_repository_the_installation_no_longer_returns_is_disconnected()
    {
        var (store, session, account) = await ArrangeAsync();
        using var _ = store;
        using var __ = session;

        var github = new FakeInstallationRepositories { Repositories = { Live(KeptRepoId, "acme/kept") } };
        await CreateReconciler(session, github).ReconcileAsync(account);
        await session.SaveChangesAsync();

        var kept = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, KeptRepoId));
        var gone = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, GoneRepoId));

        kept!.Connection.Should().Be(RepositoryConnection.Connected);
        gone!.Connection.Should().Be(RepositoryConnection.Disconnected);
        gone.DisconnectedReason.Should().Be(DisconnectedReasons.RemovedFromInstallation);
    }

    [Fact]
    public async Task A_transient_GitHub_failure_changes_nothing()
    {
        var (store, session, account) = await ArrangeAsync();
        using var _ = store;
        using var __ = session;

        // The dangerous case. "GitHub did not answer" must never be read as "the installation holds
        // nothing", or one bad night disconnects every repository the service knows about.
        var github = new FakeInstallationRepositories { Throws = new HttpRequestException("connection reset") };
        await new Func<Task>(() => CreateReconciler(session, github).ReconcileAsync(account)).Should().ThrowExactlyAsync<HttpRequestException>();

        var kept = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, KeptRepoId));
        var gone = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, GoneRepoId));

        kept!.Connection.Should().Be(RepositoryConnection.Connected);
        gone!.Connection.Should().Be(RepositoryConnection.Connected);
        ((await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, AccountId)))!.InstallationId).Should().Be(InstallationId);
    }

    [Fact]
    public async Task A_server_error_is_transient_too()
    {
        var (store, session, account) = await ArrangeAsync();
        using var _ = store;
        using var __ = session;

        // A 5xx is an Octokit ApiException, the same base type as the 404 that DOES mean absence —
        // so this pins down that the classification looks at the status, not at the exception family.
        var github = new FakeInstallationRepositories
        {
            Throws = new ApiException("bad gateway", System.Net.HttpStatusCode.BadGateway),
        };
        await new Func<Task>(() => CreateReconciler(session, github).ReconcileAsync(account)).Should().ThrowExactlyAsync<ApiException>();

        var gone = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, GoneRepoId));
        gone!.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task A_missing_installation_disconnects_the_whole_account()
    {
        var (store, session, account) = await ArrangeAsync();
        using var _ = store;
        using var __ = session;

        var github = new FakeInstallationRepositories { Throws = new NotFoundException("gone", System.Net.HttpStatusCode.NotFound) };
        await CreateReconciler(session, github).ReconcileAsync(account);
        await session.SaveChangesAsync();

        var reloaded = await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, AccountId));
        reloaded!.InstallationId.Should().NotHaveValue();

        foreach (var id in new[] { KeptRepoId, GoneRepoId })
        {
            var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, id));
            repository!.Connection.Should().Be(RepositoryConnection.Disconnected);
            repository.DisconnectedReason.Should().Be(DisconnectedReasons.IntegrationRemoved);
        }
    }

    [Fact]
    public async Task A_rename_we_were_never_told_about_is_repaired_and_the_old_name_remembered()
    {
        var (store, session, account) = await ArrangeAsync();
        using var _ = store;
        using var __ = session;

        var github = new FakeInstallationRepositories
        {
            Repositories = { Live(KeptRepoId, "acme/renamed"), Live(GoneRepoId, "acme/gone") },
        };
        await CreateReconciler(session, github).ReconcileAsync(account);
        await session.SaveChangesAsync();

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, KeptRepoId));
        repository!.FullName.Should().Be("acme/renamed");
        repository.Name.Should().Be("renamed");
        repository.PreviousFullNames.Should().Contain("acme/kept");
    }

    [Fact]
    public async Task A_disconnected_repository_that_comes_back_is_reconnected()
    {
        var (store, session, account) = await ArrangeAsync();
        using var _ = store;
        using var __ = session;

        var gone = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, GoneRepoId));
        gone!.Connection = RepositoryConnection.Disconnected;
        gone.DisconnectedReason = DisconnectedReasons.RemovedFromInstallation;
        gone.DisconnectedAtUtc = DateTime.UtcNow;
        await session.SaveChangesAsync();
        WaitForIndexing(store);

        var github = new FakeInstallationRepositories
        {
            Repositories = { Live(KeptRepoId, "acme/kept"), Live(GoneRepoId, "acme/gone") },
        };
        await CreateReconciler(session, github).ReconcileAsync(account);
        await session.SaveChangesAsync();

        var reloaded = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, GoneRepoId));
        reloaded!.Connection.Should().Be(RepositoryConnection.Connected);
        reloaded.DisconnectedReason.Should().BeNull();
    }
}

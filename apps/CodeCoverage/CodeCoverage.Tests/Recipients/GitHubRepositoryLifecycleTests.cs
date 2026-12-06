using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Recipients;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Webhooks.GitHub.Messages;
using Octokit.Webhooks;
using Raven.Client.Documents.Session;
using Xunit;

namespace CodeCoverage.Tests.Recipients;

/// <summary>
/// The repository lifecycle: what happens to our documents when a repository is renamed,
/// transferred, archived, deleted on GitHub, or removed from an installation.
/// <para>
/// None of this had a test. The handler had exactly one branch — <c>deleted</c>, which hard-deleted
/// the Repository document and orphaned every Commit and Build beneath it — while
/// <c>transferred</c>, <c>renamed</c> and the rest fell through a single upsert that could not
/// express "this left us". The <c>installation_repositories</c> branch had never executed at all,
/// because the webhooks library dropped that event before any app could see it, so its
/// <c>session.Delete</c> was live, unreviewed and about to run for the first time.
/// </para>
/// <para>
/// Events are fed as raw JSON, which is the real seam: the recipient deserializes
/// <c>EventJson</c> itself, so this exercises Octokit's converters exactly as production does.
/// </para>
/// </summary>
public class GitHubRepositoryLifecycleTests : CoverageRavenTest
{
    protected override bool DeployIndexes => true;

    private const long RepoId = 777;
    private const long OldOwnerId = 11;
    private const long NewOwnerId = 22;

    private sealed class RecordingMessageBus : IMessageBus
    {
        // Routes the options overload onto the three this fake records, so it sees every publish.
        public Task BroadcastAsync<TMessage>(TMessage message, BroadcastOptions options, CancellationToken cancellationToken = default)
            => options.DeduplicationKey is { } key ? BroadcastOnceAsync(message, key, cancellationToken)
             : options.Delay is { } delay ? DelayBroadcastAsync(message, delay, cancellationToken)
             : BroadcastAsync(message, cancellationToken);

        public List<object> Messages { get; } = [];
        public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default)
        {
            Messages.Add(message!);
            return Task.CompletedTask;
        }
        public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default)
            => BroadcastAsync(message, cancellationToken);
        public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default)
            => BroadcastAsync(message, cancellationToken);
    }

    /// <summary>
    /// Runs the neutral half of the pipeline over whatever the GitHub half broadcast.
    /// </summary>
    /// <remarks>
    /// ⚠️ <b>Every repository lifecycle fact now crosses this boundary</b>, not just the owner
    /// rename: GitHub normalises the payload and raises a neutral event, and
    /// <see cref="ForgeEventsRecipient"/> performs the write. That is the whole point of the split —
    /// a second forge writes a normaliser and nothing else — so these tests deliberately assert
    /// across BOTH halves. A normaliser that emits a well-formed event nobody acts on would pass a
    /// narrower test and leave every repository stale, which is exactly the state two of these
    /// events were in before they were wired.
    /// </remarks>
    private static async Task DeliverForgeEventsAsync(IAsyncDocumentSession session, RecordingMessageBus bus)
    {
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.None));
        services.AddCoverageSession(session);
        services.AddSingleton<IMessageBus>(bus);
        var forge = new CodeCoverage.Tests.Services.ScriptedDiffService();
        services.AddSingleton<CodeCoverage.Forge.IForgeIntegration>(forge);
        services.AddSingleton<CodeCoverage.Forge.IForgeIntegrationResolver>(forge);
        services.AddScoped<ForgeEventsRecipient>();
        var recipient = services.BuildServiceProvider().GetRequiredService<ForgeEventsRecipient>();

        // ⚠️ DRAINS. A test that delivers after each webhook would otherwise re-deliver every
        // earlier event on every call, which both hides ordering bugs and invents ones that are not
        // there. Non-forge messages (ReconcileAccountMessage) stay, because tests assert on them.
        foreach (var message in bus.Messages.ToArray())
        {
            switch (message)
            {
                case CodeCoverage.Forge.ForgeWebhookMessage<CodeCoverage.Forge.OwnerRenamed> ownerRenamed:
                    await recipient.HandleAsync(ownerRenamed);
                    bus.Messages.Remove(message);
                    break;
                case CodeCoverage.Forge.ForgeWebhookMessage<CodeCoverage.Forge.RepositoryRenamed> repositoryRenamed:
                    await recipient.HandleAsync(repositoryRenamed);
                    bus.Messages.Remove(message);
                    break;
                case CodeCoverage.Forge.ForgeWebhookMessage<CodeCoverage.Forge.RepositoryConnectionChanged> connection:
                    await recipient.HandleAsync(connection);
                    bus.Messages.Remove(message);
                    break;
            }
        }
    }

    /// <summary>
    /// Runs the GitHub normaliser over one webhook, then delivers whatever it raised.
    /// </summary>
    /// <remarks>
    /// ⚠️ Both halves, always. The repository lifecycle writes live in the neutral consumer now, so
    /// a test that ran only the normaliser would assert on a document nothing had written yet — and
    /// would pass for any normaliser that raised nothing at all.
    /// </remarks>
    private static async Task<RecordingMessageBus> HandleAndDeliverAsync(IAsyncDocumentSession session, GitHubWebhookMessage message)
    {
        var bus = new RecordingMessageBus();
        await CreateRecipient(session, bus).HandleAsync(message);
        await DeliverForgeEventsAsync(session, bus);
        return bus;
    }

    private static GitHubEventsRecipient CreateRecipient(IAsyncDocumentSession session, RecordingMessageBus? bus = null)
    {
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.None));
        services.AddCoverageSession(session);
        services.AddSingleton<IMessageBus>(bus ?? new RecordingMessageBus());
        // Required since branch deletion landed: the recipient [Inject]s it, so without a
        // registration every test here fails at construction rather than on an assertion.
        services.AddSingleton<MintPlayer.Spark.Webhooks.GitHub.Services.IGitHubInstallationService>(
            NSubstitute.Substitute.For<MintPlayer.Spark.Webhooks.GitHub.Services.IGitHubInstallationService>());
        services.AddSingleton<CodeCoverage.Services.IGitHubIndexQueries, CodeCoverage.Services.GitHubIndexQueries>();
        services.AddScoped<GitHubEventsRecipient>();
        return services.BuildServiceProvider().GetRequiredService<GitHubEventsRecipient>();
    }

    private static string InstallationJson(string action, string repositories = "") => $$"""
        {
          "action": "{{action}}",
          "installation": {
            "id": 1, "node_id": "I_1", "app_id": 5, "app_slug": "coverage", "target_id": {{OldOwnerId}},
            "target_type": "Organization", "account": {{OwnerJson(OldOwnerId, "acme")}},
            "repository_selection": "all",
            "access_tokens_url": "https://api.github.com/app/installations/1/access_tokens",
            "repositories_url": "https://api.github.com/installation/repositories",
            "html_url": "https://github.com/settings/installations/1",
            "events": [], "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
            "permissions": {}, "single_file_name": null, "suspended_by": null, "suspended_at": null
          },
          {{(repositories == "" ? "" : $"\"repositories\": [{repositories}],")}}
          "sender": {{OwnerJson(OldOwnerId, "acme")}}
        }
        """;

    private static GitHubWebhookMessage Message(string eventType, string json) => new()
    {
        Headers = new WebhookHeaders(),
        InstallationId = 1,
        RepositoryFullName = "acme/widgets",
        EventType = eventType,
        EventJson = json,
    };

    private static string OwnerJson(long id, string login) => $$"""
        {
          "login": "{{login}}", "id": {{id}}, "node_id": "U_{{id}}", "type": "Organization",
          "avatar_url": "https://avatars.example/u/{{id}}",
          "gravatar_id": "", "url": "https://api.github.com/users/{{login}}",
          "html_url": "https://github.com/{{login}}",
          "followers_url": "https://api.github.com/users/{{login}}/followers",
          "following_url": "https://api.github.com/users/{{login}}/following{/other_user}",
          "gists_url": "https://api.github.com/users/{{login}}/gists{/gist_id}",
          "starred_url": "https://api.github.com/users/{{login}}/starred{/owner}{/repo}",
          "subscriptions_url": "https://api.github.com/users/{{login}}/subscriptions",
          "organizations_url": "https://api.github.com/users/{{login}}/orgs",
          "repos_url": "https://api.github.com/users/{{login}}/repos",
          "events_url": "https://api.github.com/users/{{login}}/events{/privacy}",
          "received_events_url": "https://api.github.com/users/{{login}}/received_events",
          "site_admin": false
        }
        """;

    private static string RepositoryJson(long ownerId, string owner, string name, bool archived = false) => $$"""
        {
          "id": {{RepoId}}, "node_id": "R_1", "name": "{{name}}", "full_name": "{{owner}}/{{name}}",
          "private": false, "owner": {{OwnerJson(ownerId, owner)}},
          "html_url": "https://github.com/{{owner}}/{{name}}",
          "description": null, "fork": false,
          "url": "https://api.github.com/repos/{{owner}}/{{name}}",
          "created_at": "2026-01-01T00:00:00Z",
          "updated_at": "2026-01-01T00:00:00Z",
          "pushed_at": "2026-01-01T00:00:00Z",
          "git_url": "git://github.com/{{owner}}/{{name}}.git",
          "ssh_url": "git@github.com:{{owner}}/{{name}}.git",
          "clone_url": "https://github.com/{{owner}}/{{name}}.git",
          "svn_url": "https://github.com/{{owner}}/{{name}}",
          "homepage": null, "size": 1, "stargazers_count": 0, "watchers_count": 0,
          "language": null, "has_issues": true, "has_projects": true, "has_downloads": true,
          "has_wiki": true, "has_pages": false, "forks_count": 0, "mirror_url": null,
          "archived": {{(archived ? "true" : "false")}}, "disabled": false, "open_issues_count": 0, "license": null,
          "allow_forking": true, "is_template": false, "topics": [], "visibility": "public",
          "forks": 0, "open_issues": 0, "watchers": 0, "default_branch": "master"
        }
        """;

    /// <summary>
    /// Octokit deserializes a repository event into an action-specific subclass, and
    /// <c>renamed</c>, <c>transferred</c> and <c>edited</c> each declare <c>changes</c> required —
    /// so a fixture without it throws rather than producing a half-populated event. GitHub always
    /// sends it for those actions; these mirror the real shapes.
    /// </summary>
    private static string ChangesFor(string action, string previousName) => action switch
    {
        "renamed" => $$"""
            "changes": { "repository": { "name": { "from": "{{previousName}}" } } },
            """,
        "transferred" => $$"""
            "changes": { "owner": { "from": { "organization": {{OwnerJson(OldOwnerId, "acme")}} } } },
            """,
        "edited" => """
            "changes": { "default_branch": { "from": "main" } },
            """,
        _ => string.Empty,
    };

    private static string RepositoryEventJson(string action, long ownerId, string owner, string name,
        bool archived = false, string previousName = "widgets") => $$"""
        {
          "action": "{{action}}",
          {{ChangesFor(action, previousName)}}
          "repository": {{RepositoryJson(ownerId, owner, name, archived)}},
          "sender": {{OwnerJson(ownerId, owner)}}
        }
        """;

    private static string InstallationRepositoriesJson(string action, string added, string removed) => $$"""
        {
          "action": "{{action}}",
          "installation": {
            "id": 1, "node_id": "I_1", "app_id": 5, "app_slug": "coverage", "target_id": {{OldOwnerId}},
            "target_type": "Organization", "account": {{OwnerJson(OldOwnerId, "acme")}},
            "repository_selection": "selected",
            "access_tokens_url": "https://api.github.com/app/installations/1/access_tokens",
            "repositories_url": "https://api.github.com/installation/repositories",
            "html_url": "https://github.com/settings/installations/1",
            "events": [], "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
            "permissions": {}, "single_file_name": null, "suspended_by": null, "suspended_at": null
          },
          "repository_selection": "selected",
          "repositories_added": [{{added}}],
          "repositories_removed": [{{removed}}],
          "requester": null,
          "sender": {{OwnerJson(OldOwnerId, "acme")}}
        }
        """;

    private static string LiteRepositoryJson(string owner, string name) => $$"""
        { "id": {{RepoId}}, "node_id": "R_1", "name": "{{name}}", "full_name": "{{owner}}/{{name}}", "private": false }
        """;

    /// <summary>Seeds a connected repository plus a commit under it, so orphaning is observable.</summary>
    private static async Task SeedAsync(IAsyncDocumentSession session, string owner = "acme", string name = "widgets")
    {
        var account = new Account { GitHubId = OldOwnerId, Login = owner, Type = "Organization" };
        await session.StoreAsync(account, Account.DocumentId(EForgeProvider.GitHub, OldOwnerId));

        await session.StoreAsync(new Repository
        {
            GitHubId = RepoId,
            Account = Account.DocumentId(EForgeProvider.GitHub, OldOwnerId),
            Name = name,
            FullName = $"{owner}/{name}",
            OwnerLogin = owner,
        }, Repository.DocumentId(EForgeProvider.GitHub, RepoId));

        await session.StoreAsync(new Commit
        {
            Sha = "abc",
            Repository = Repository.DocumentId(EForgeProvider.GitHub, RepoId),
            FirstSeenAtUtc = DateTimeOffset.UtcNow,
        }, Commit.DocumentId(EForgeProvider.GitHub, RepoId, "abc"));

        await session.SaveChangesAsync();
    }

    [Fact]
    public async Task A_repository_deleted_on_GitHub_is_disconnected_and_its_history_survives()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,
            Message("repository", RepositoryEventJson("deleted", OldOwnerId, "acme", "widgets")));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Connection.Should().Be(RepositoryConnection.Disconnected);
        repository.DisconnectedReason.Should().Be(DisconnectedReasons.DeletedOnForge);

        // The point of not deleting: the commit under it is still reachable, so a report link
        // someone shared still resolves.
        (await session.LoadAsync<Commit>(Commit.DocumentId(EForgeProvider.GitHub, RepoId, "abc"))).Should().NotBeNull();
    }

    /// <summary>
    /// `repository.transferred` means we <em>gained</em> a repository, not that we lost one.
    /// <para>
    /// Measured against the real API on 2026-09-05 by transferring MintPlayer/CodeCoverage out of
    /// the organization and back: the installation that gains the repository receives
    /// `repository.transferred` followed by `installation_repositories.added`, while the one losing
    /// it receives `installation_repositories.removed` and <b>no repository event at all</b>.
    /// </para>
    /// <para>
    /// So this must re-parent and stay connected. Disconnecting here — which is what the event's
    /// name invites — would mark a repository we can plainly see as unreachable and then depend on
    /// the `added` that follows to undo it, resting correctness on the delivery order of two
    /// independently queued messages.
    /// </para>
    /// </summary>
    [Fact]
    public async Task A_transfer_reparents_the_repository_and_leaves_it_connected()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,
            Message("repository", RepositoryEventJson("transferred", NewOwnerId, "acme-archive", "widgets")));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.FullName.Should().Be("acme-archive/widgets");
        repository.OwnerLogin.Should().Be("acme-archive");
        // Written from the loaded account's id, which is lower case (#536 D7).
        repository.Account.Should().Be(Account.DocumentId(EForgeProvider.GitHub, NewOwnerId).ToLowerInvariant());
        repository.PreviousFullNames.Should().Contain("acme/widgets");
        repository.Connection.Should().Be(RepositoryConnection.Connected);
        repository.DisconnectedReason.Should().BeNull();
    }

    /// <summary>
    /// The other half of the same measurement, and the exact shape of the production bug: a repo
    /// transferred out of the organization is reported only as a shrinking repository set. This is
    /// the delivery the webhooks library used to discard, which is why MintPlayer/CodeCoverage went
    /// on being advertised for days after it left.
    /// </summary>
    [Fact]
    public async Task Losing_a_repository_is_reported_only_as_a_removal_and_that_is_what_disconnects()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,Message(
            "installation_repositories",
            InstallationRepositoriesJson("removed", added: "", removed: LiteRepositoryJson("acme", "widgets"))));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Connection.Should().Be(RepositoryConnection.Disconnected);
        repository.DisconnectedReason.Should().Be(DisconnectedReasons.RemovedFromInstallation);
    }

    /// <summary>
    /// The real gaining sequence, in the order GitHub delivered it (10:25:20 then 10:25:21), and
    /// again in the reverse order — because two messages on two queues have no guaranteed
    /// processing order, and the end state must not depend on it.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Gaining_a_repository_ends_connected_whichever_order_the_two_events_are_processed(bool reversed)
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var bus = new RecordingMessageBus();
        var recipient = CreateRecipient(session, bus);
        var transferred = Message("repository", RepositoryEventJson("transferred", NewOwnerId, "acme-archive", "widgets"));
        var added = Message("installation_repositories",
            InstallationRepositoriesJson("added", added: LiteRepositoryJson("acme-archive", "widgets"), removed: ""));

        foreach (var message in reversed ? new[] { added, transferred } : new[] { transferred, added })
            await recipient.HandleAsync(message);
            await DeliverForgeEventsAsync(session, bus);

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task A_rename_records_the_old_name_and_stays_connected()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,
            Message("repository", RepositoryEventJson("renamed", OldOwnerId, "acme", "gadgets")));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.FullName.Should().Be("acme/gadgets");
        repository.PreviousFullNames.Should().Contain("acme/widgets");
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task Archiving_does_not_disconnect_because_an_archived_repository_is_still_ours()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,
            Message("repository", RepositoryEventJson("archived", OldOwnerId, "acme", "widgets", archived: true)));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Archived.Should().BeTrue();
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task A_repository_removed_from_an_installation_is_disconnected_not_deleted()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,Message(
            "installation_repositories",
            InstallationRepositoriesJson("removed", added: "", removed: LiteRepositoryJson("acme", "widgets"))));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Connection.Should().Be(RepositoryConnection.Disconnected);
        repository.DisconnectedReason.Should().Be(DisconnectedReasons.RemovedFromInstallation);
        (await session.LoadAsync<Commit>(Commit.DocumentId(EForgeProvider.GitHub, RepoId, "abc"))).Should().NotBeNull();
    }

    [Fact]
    public async Task Adding_a_repository_back_to_an_installation_reconnects_it()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var bus = new RecordingMessageBus();
        var recipient = CreateRecipient(session, bus);
        await recipient.HandleAsync(Message(
            "installation_repositories",
            InstallationRepositoriesJson("removed", added: "", removed: LiteRepositoryJson("acme", "widgets"))));
        await DeliverForgeEventsAsync(session, bus);
        await recipient.HandleAsync(Message(
            "installation_repositories",
            InstallationRepositoriesJson("added", added: LiteRepositoryJson("acme", "widgets"), removed: "")));
        await DeliverForgeEventsAsync(session, bus);

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Connection.Should().Be(RepositoryConnection.Connected);
        repository.DisconnectedReason.Should().BeNull();
        repository.DisconnectedAtUtc.Should().NotHaveValue();
    }

    /// <summary>
    /// When the App is installed on both the source and the destination of a transfer, one move
    /// produces three events from two installations. Measured 2026-09-05 by transferring a probe
    /// repository from the MintPlayer org to a personal account, both installed org-wide:
    ///
    /// <code>
    /// 10:58:49  installation_repositories.removed   installation 153617061 (MintPlayer)
    /// 10:58:51  repository.transferred              installation 153539439 (personal)
    /// 10:58:51  installation_repositories.added     installation 153539439 (personal)
    /// </code>
    ///
    /// Two seconds apart, on two queues, with no ordering guarantee. If the removal is applied
    /// after the others it would disconnect a repository the App can plainly still see — so
    /// ownership, not arrival order, decides: a removal from an account that no longer owns the
    /// repository is stale.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_removal_from_the_previous_owner_cannot_disconnect_a_repository_that_moved_to_us(bool removalLast)
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var bus = new RecordingMessageBus();
        var recipient = CreateRecipient(session, bus);
        var removedByOldOwner = Message("installation_repositories",
            InstallationRepositoriesJson("removed", added: "", removed: LiteRepositoryJson("acme", "widgets")));
        var gained = Message("repository", RepositoryEventJson("transferred", NewOwnerId, "acme-archive", "widgets"));

        foreach (var message in removalLast ? new[] { gained, removedByOldOwner } : new[] { removedByOldOwner, gained })
            await recipient.HandleAsync(message);
            await DeliverForgeEventsAsync(session, bus);

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.Account.Should().Be(Account.DocumentId(EForgeProvider.GitHub, NewOwnerId).ToLowerInvariant());
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    /// <summary>
    /// The guard must not swallow the case it was not written for: when nobody else has claimed the
    /// repository, a removal from its current owner is exactly the transfer-away signal, and the
    /// only one we get.
    /// </summary>
    [Fact]
    public async Task A_removal_from_the_current_owner_still_disconnects()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        await HandleAndDeliverAsync(session,Message("installation_repositories",
            InstallationRepositoriesJson("removed", added: "", removed: LiteRepositoryJson("acme", "widgets"))));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.Connection.Should().Be(RepositoryConnection.Disconnected);
        repository.DisconnectedReason.Should().Be(DisconnectedReasons.RemovedFromInstallation);
    }

    /// <summary>
    /// A repository the App has just been granted. It arrives with no document of its own, so this
    /// also covers the create half of every upsert path.
    /// </summary>
    [Fact]
    public async Task A_repository_created_on_GitHub_is_stored_and_connected()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();

        await HandleAndDeliverAsync(session,
            Message("repository", RepositoryEventJson("created", OldOwnerId, "acme", "widgets")));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.FullName.Should().Be("acme/widgets");
        repository.DefaultBranch.Should().Be("master");
        repository.Connection.Should().Be(RepositoryConnection.Connected);
        ((await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, OldOwnerId)))!.Login).Should().Be("acme");
    }

    /// <summary>
    /// Visibility keys on <c>IsPrivate</c>, so a repository going private has to move it or a
    /// previously-public repository's coverage stays world-readable.
    /// </summary>
    [Theory]
    [InlineData("privatized", true)]
    [InlineData("publicized", false)]
    public async Task Changing_visibility_on_GitHub_moves_IsPrivate(string action, bool expectedPrivate)
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var json = RepositoryEventJson(action, OldOwnerId, "acme", "widgets")
            .Replace("\"private\": false", $"\"private\": {(expectedPrivate ? "true" : "false")}");
        await HandleAndDeliverAsync(session,Message("repository", json));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.IsPrivate.Should().Be(expectedPrivate);
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task Unarchiving_clears_the_archived_flag()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var bus = new RecordingMessageBus();
        var recipient = CreateRecipient(session, bus);
        await recipient.HandleAsync(Message("repository",
            RepositoryEventJson("archived", OldOwnerId, "acme", "widgets", archived: true)));
        await DeliverForgeEventsAsync(session, bus);
        await recipient.HandleAsync(Message("repository",
            RepositoryEventJson("unarchived", OldOwnerId, "acme", "widgets", archived: false)));
        await DeliverForgeEventsAsync(session, bus);

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.Archived.Should().BeFalse();
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task Installing_the_App_records_the_installation_and_its_repositories()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();

        await HandleAndDeliverAsync(session,Message("installation",
            InstallationJson("created", repositories: LiteRepositoryJson("acme", "widgets"))));

        var account = await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, OldOwnerId));
        account!.InstallationId.Should().Be(1);
        account.Type.Should().Be("Organization");

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository.Should().NotBeNull();
        repository.Connection.Should().Be(RepositoryConnection.Connected);
    }

    [Fact]
    public async Task Uninstalling_the_App_disconnects_the_accounts_repositories_permanently()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);
        WaitForIndexing(store);

        await HandleAndDeliverAsync(session,Message("installation", InstallationJson("deleted")));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.Connection.Should().Be(RepositoryConnection.Disconnected);
        repository.DisconnectedReason.Should().Be(DisconnectedReasons.IntegrationRemoved);
        (await session.LoadAsync<Commit>(Commit.DocumentId(EForgeProvider.GitHub, RepoId, "abc"))).Should().NotBeNull();
    }

    /// <summary>
    /// D11: the payload announces that the set changed, so the authoritative answer is asked for.
    /// Without this the narrowing case — `added` with an empty `repositories_removed` — silently
    /// leaves every other repository of the account advertised.
    /// </summary>
    [Theory]
    [InlineData("added")]
    [InlineData("removed")]
    public async Task Any_installation_repositories_event_asks_for_a_reconcile(string action)
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var bus = new RecordingMessageBus();
        var lite = LiteRepositoryJson("acme", "widgets");
        await CreateRecipient(session, bus).HandleAsync(Message("installation_repositories",
            InstallationRepositoriesJson(action,
                added: action == "added" ? lite : "",
                removed: action == "removed" ? lite : "")));

        bus.Messages.OfType<CodeCoverage.Ingestion.ReconcileAccountMessage>().Should().Contain(m => m.AccountId == OldOwnerId && m.Provider == EForgeProvider.GitHub);
    }

    [Fact]
    public async Task Suspending_the_App_disconnects_the_accounts_repositories_as_temporary()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);
        WaitForIndexing(store);

        await HandleAndDeliverAsync(session,Message("installation", InstallationJson("suspend")));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.Connection.Should().Be(RepositoryConnection.Disconnected);
        repository.DisconnectedReason.Should().Be(DisconnectedReasons.IntegrationSuspended);
        ((await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, OldOwnerId)))!.InstallationId).Should().NotHaveValue();
    }

    /// <summary>
    /// The gap this test exists for: GitHub populates the installation event's <c>repositories</c>
    /// array on <c>created</c> and <c>deleted</c>, but not on <c>unsuspend</c>. So the upsert that
    /// looks like it reconnects everything reconnects nothing, and an account's repositories would
    /// stay hidden for up to a day after the App is re-enabled. The reconcile broadcast is what
    /// actually restores them.
    /// </summary>
    [Fact]
    public async Task Unsuspending_asks_for_a_reconcile_because_the_payload_lists_no_repositories()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);
        WaitForIndexing(store);

        var bus = new RecordingMessageBus();
        var recipient = CreateRecipient(session, bus);
        await recipient.HandleAsync(Message("installation", InstallationJson("suspend")));
        await DeliverForgeEventsAsync(session, bus);
        await recipient.HandleAsync(Message("installation", InstallationJson("unsuspend")));
        await DeliverForgeEventsAsync(session, bus);

        var account = await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, OldOwnerId));
        account!.InstallationId.Should().HaveValue();

        var reconcile = bus.Messages.OfType<CodeCoverage.Ingestion.ReconcileAccountMessage>().ToList();
        reconcile.Should().Contain(m => m.AccountId == OldOwnerId && m.Provider == EForgeProvider.GitHub);
    }

    /// <summary>
    /// Org renames arrive as `organization.renamed`, not `installation_target`. Measured
    /// 2026-09-05: neither Coverage app subscribes to `installation_target`, and an App receives
    /// only what it subscribes to — so a handler listening for it alone would never have run.
    /// </summary>
    [Fact]
    public async Task An_organization_rename_rewrites_the_account_and_every_full_name_under_it()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);
        WaitForIndexing(store);

        var json = $$"""
            {
              "action": "renamed",
              "organization": {{OwnerJson(OldOwnerId, "acme-renamed")}},
              "changes": { "login": { "from": "acme" } },
              "sender": {{OwnerJson(OldOwnerId, "acme-renamed")}}
            }
            """;
        var bus = new RecordingMessageBus();
        await CreateRecipient(session, bus).HandleAsync(Message("organization", json));
        await DeliverForgeEventsAsync(session, bus);

        var account = await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, OldOwnerId));
        account!.Login.Should().Be("acme-renamed");

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.FullName.Should().Be("acme-renamed/widgets");
        repository.OwnerLogin.Should().Be("acme-renamed");
        repository.PreviousFullNames.Should().Contain("acme/widgets");
    }

    [Fact]
    public async Task An_organization_event_that_is_not_a_rename_changes_nothing()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        var json = $$"""
            {
              "action": "member_added",
              "organization": {{OwnerJson(OldOwnerId, "acme")}},
              "sender": {{OwnerJson(OldOwnerId, "acme")}}
            }
            """;
        await HandleAndDeliverAsync(session,Message("organization", json));

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        repository!.FullName.Should().Be("acme/widgets");
        repository.PreviousFullNames.Should().BeEmpty();
    }

    [Fact]
    public async Task An_account_we_already_knew_learns_that_its_login_changed()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        // The guard this replaces refreshed the login only when it was empty, so a rename of an
        // account we already knew was ignored — and which event arrived next decided whether we
        // ever found out.
        await HandleAndDeliverAsync(session,
            Message("repository", RepositoryEventJson("edited", OldOwnerId, "acme-renamed", "widgets")));

        var account = await session.LoadAsync<Account>(Account.DocumentId(EForgeProvider.GitHub, OldOwnerId));
        account.Should().NotBeNull();
        account.Login.Should().Be("acme-renamed");
    }

    // ── Commit-graph mirrors die with the access (#504, PRD §5.2) ────────────────────────────────

    /// <summary>Seeds a mirror for the fixture repository, then runs whatever deletions a webhook queued.</summary>
    private static async Task<CommitGraph.CommitGraphKit> SeedMirrorAsync(Raven.Client.Documents.IDocumentStore store)
    {
        var kit = new CommitGraph.CommitGraphKit(store);
        await CommitGraph.CommitGraphKit.SeedMirrorAsync(store, kit.Sidecar, RepoId, 10, DateTime.UtcNow);
        return kit;
    }

    private static async Task RunMirrorDeletionsAsync(CommitGraph.CommitGraphKit kit, RecordingMessageBus bus)
    {
        foreach (var message in bus.Messages.OfType<global::CodeCoverage.CommitGraph.DeleteCommitGraphMirrorMessage>().ToList())
            await new global::CodeCoverage.CommitGraph.DeleteCommitGraphMirrorRecipient(
                kit.Get<global::CodeCoverage.CommitGraph.ICommitGraphMirrors>()).HandleAsync(message);
    }

    [Fact]
    public async Task Removing_a_repository_from_the_installation_deletes_its_commit_graph_mirror()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);
        var kit = await SeedMirrorAsync(store);

        var bus = await HandleAndDeliverAsync(session, Message(
            "installation_repositories",
            InstallationRepositoriesJson("removed", added: "", removed: LiteRepositoryJson("acme", "widgets"))));
        await RunMirrorDeletionsAsync(kit, bus);

        kit.Sidecar.Deletes.Should().Equal($"github/{RepoId}");
        using var check = store.OpenAsyncSession();
        (await check.LoadAsync<RepositoryGraphState>(RepositoryGraphState.ForRepository(Repository.DocumentId(EForgeProvider.GitHub, RepoId))))
            .Should().BeNull();
    }

    [Fact]
    public async Task Uninstalling_the_App_deletes_the_commit_graph_mirrors_of_its_repositories()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);
        WaitForIndexing(store);
        var kit = await SeedMirrorAsync(store);

        var bus = await HandleAndDeliverAsync(session, Message("installation", InstallationJson("deleted")));
        await RunMirrorDeletionsAsync(kit, bus);

        kit.Sidecar.Deletes.Should().Equal($"github/{RepoId}");
    }

    [Fact]
    public async Task A_push_refreshes_an_existing_mirror_and_never_creates_one()
    {
        using var store = GetDocumentStore();
        using var session = store.OpenAsyncSession();
        await SeedAsync(session);

        // No mirror: nothing queued.
        var before = new RecordingMessageBus();
        await CreateRecipient(session, before).HandleAsync(Message("push", PushJson()));
        before.Messages.OfType<global::CodeCoverage.CommitGraph.FetchCommitGraphMessage>().Should().BeEmpty();

        // With one: a refresh that may not clone. A fresh session, as each delivery gets: the first
        // one remembers the state id as missing.
        await SeedMirrorAsync(store);
        using var next = store.OpenAsyncSession();
        var after = new RecordingMessageBus();
        await CreateRecipient(next, after).HandleAsync(Message("push", PushJson()));
        after.Messages.OfType<global::CodeCoverage.CommitGraph.FetchCommitGraphMessage>()
            .Should().ContainSingle().Which.AllowClone.Should().BeFalse();
    }

    /// <summary>A minimal push of one commit to the default branch.</summary>
    private static string PushJson() => $$"""
        {
          "ref": "refs/heads/master",
          "before": "0000000000000000000000000000000000000001",
          "after": "0000000000000000000000000000000000000002",
          "created": false, "deleted": false, "forced": false, "base_ref": null,
          "compare": "https://github.com/acme/widgets/compare/a...b",
          "commits": [],
          "head_commit": {
            "id": "0000000000000000000000000000000000000002", "tree_id": "0000000000000000000000000000000000000003",
            "distinct": true, "message": "Test commit", "timestamp": "2026-01-01T00:00:00Z",
            "url": "https://github.com/acme/widgets/commit/2",
            "author": { "name": "Test Author", "email": "author@example.invalid", "username": "test-author" },
            "committer": { "name": "Test Author", "email": "author@example.invalid", "username": "test-author" },
            "added": [], "removed": [], "modified": []
          },
          "repository": {{RepositoryJson(OldOwnerId, "acme", "widgets")}},
          "pusher": { "name": "test-author", "email": "author@example.invalid" },
          "sender": {{OwnerJson(OldOwnerId, "acme")}}
        }
        """;
}

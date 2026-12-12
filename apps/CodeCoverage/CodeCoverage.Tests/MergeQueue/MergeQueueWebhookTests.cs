using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.MergeQueue;
using CodeCoverage.Recipients;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Webhooks.GitHub.Configuration;
using MintPlayer.Spark.Webhooks.GitHub.Messages;
using NSubstitute;
using Octokit.Webhooks;
using Xunit;

namespace CodeCoverage.Tests.MergeQueue;

/// <summary>
/// The GitHub normaliser's merge-queue events (PRD M5) and the forward onto the saga's lane: who the actor is (T1), which
/// deliveries are the App's own (self-echo, D46), that frequent check deliveries cost nothing while nothing is queued, and
/// that a click on the queue check's button passes both of those filters (§0 O30).
/// </summary>
public class MergeQueueWebhookTests : CoverageTest
{
    private const long AppId = 4242;
    private const string Sha = "3333333333333333333333333333333333333333";
    /// <summary>The canonical (lower-case) id: what an event carries, read off the loaded repository (#536 D7).</summary>
    internal static readonly string RepositoryId = Entities.Repository.DocumentId(EForgeProvider.GitHub, MergeQueueHarness.RepoGitHubId).ToLowerInvariant();

    internal static async Task SeedAsync(ISparkStore store, bool busy)
    {
        using var session = store.OpenSession();
        await session.StoreAsync(new Entities.Repository
        {
            GitHubId = MergeQueueHarness.RepoGitHubId, Name = "widget", FullName = "acme/widget", OwnerLogin = "acme", DefaultBranch = "master",
        }, RepositoryId);
        if (busy)
        {
            var queue = new Entities.MergeQueue { Repository = RepositoryId };
            queue.LaneFor("master").Current = MergeQueueEntry.DocumentId(RepositoryId, 7);
            await session.StoreAsync(queue, Entities.MergeQueue.DocumentId(RepositoryId));
            await session.StoreAsync(new MergeQueueEntry { Repository = RepositoryId, Number = 7, State = EMergeQueueEntryState.AwaitingChecks },
                MergeQueueEntry.DocumentId(RepositoryId, 7));
        }
        await session.SaveChangesAsync();
    }

    internal static async Task<RecordingMessageBus> DeliverAsync(IServiceProvider driver, string eventType, string json)
    {
        var store = driver.GetRequiredService<ISparkStore>();
        var bus = new RecordingMessageBus();
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.None));
        using var session = store.OpenSession();
        services.AddAppSession(session, driver);
        services.AddSingleton<MintPlayer.Spark.Messaging.Abstractions.IMessageBus>(bus);
        services.AddSingleton<MintPlayer.Spark.Webhooks.GitHub.Services.IGitHubInstallationService>(new StubGitHub());
        services.AddSingleton<CodeCoverage.Services.IGitHubIndexQueries, CodeCoverage.Services.GitHubIndexQueries>();
        services.Configure<GitHubWebhooksOptions>(o => o.ProductionAppId = AppId);
        services.AddScoped<GitHubEventsRecipient>();
        var recipient = services.BuildServiceProvider().GetRequiredService<GitHubEventsRecipient>();
        await recipient.HandleAsync(new GitHubWebhookMessage
        {
            Headers = new WebhookHeaders(),
            InstallationId = 1,
            RepositoryFullName = "acme/widget",
            EventType = eventType,
            EventJson = json,
        });
        return bus;
    }

    private static string Repo => $$$"""{"id":{{{MergeQueueHarness.RepoGitHubId}}},"full_name":"acme/widget"}""";

    private static string Labeled(string action, string label, string sender, string senderType = "User") => $$$"""
        {"action":"{{{action}}}","number":7,"pull_request":{"number":7,"merged":false},"label":{"name":"{{{label}}}"},
         "repository":{{{Repo}}},"sender":{"login":"{{{sender}}}","type":"{{{senderType}}}"}}
        """;

    private static string Issue(bool onPullRequest) => onPullRequest
        ? """{"number":7,"pull_request":{"url":"https://api.github.com/repos/acme/widget/pulls/7"}}"""
        : """{"number":7}""";

    private static string Comment(string body, string sender, bool onPullRequest = true, string senderType = "User") => $$$"""
        {"action":"created","issue":{{{Issue(onPullRequest)}}},
         "comment":{"body":{{{System.Text.Json.JsonSerializer.Serialize(body)}}},"user":{"login":"{{{sender}}}"}},
         "repository":{{{Repo}}},"sender":{"login":"{{{sender}}}","type":"{{{senderType}}}"}}
        """;

    [Fact]
    public async Task A_label_is_an_enqueue_command_of_its_sender()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "pull_request", Labeled("labeled", "merge-queue", "maintainer"));

        var command = bus.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().ContainSingle().Which.Event;
        command.Should().Be(new MergeQueueCommandIssued(RepositoryId, 7, EMergeQueueCommand.Enqueue, "maintainer", EMergeQueueCommandSource.Label, "merge-queue"));
    }

    [Fact]
    public async Task An_unlabel_is_a_dequeue_command()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "pull_request", Labeled("unlabeled", "merge-queue", "maintainer"));

        bus.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().ContainSingle().Which.Event.Command.Should().Be(EMergeQueueCommand.Dequeue);
    }

    [Fact]
    public async Task A_bots_label_or_comment_is_never_a_command()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        // The App's own label removal on eviction arrives exactly like this (D46).
        var label = await DeliverAsync(Services, "pull_request", Labeled("unlabeled", "merge-queue", "coveragedevelopment[bot]", "Bot"));
        var comment = await DeliverAsync(Services, "issue_comment", Comment("/queue", "dependabot[bot]", senderType: "Bot"));

        label.Messages.Should().BeEmpty();
        comment.Messages.Should().BeEmpty();
    }

    [Fact]
    public async Task A_comment_command_acts_for_the_commenter_not_for_whom_it_names()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/queue as @maintainer\nplease", "outsider"));

        var command = bus.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().ContainSingle().Which.Event;
        command.ActorLogin.Should().Be("outsider", "T1: the actor is the signed delivery's sender");
        command.Source.Should().Be(EMergeQueueCommandSource.Comment);
        command.Command.Should().Be(EMergeQueueCommand.Enqueue);
    }

    [Theory]
    [InlineData("/dequeue", true, true)]
    [InlineData("  /QUEUE", true, true)]
    [InlineData("please /queue this", true, false)]
    [InlineData("/queued", true, false)]
    [InlineData("/queue", false, false)]
    public async Task Only_a_leading_command_on_a_pull_request_counts(string body, bool onPullRequest, bool raised)
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment(body, "maintainer", onPullRequest));

        bus.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().HaveCount(raised ? 1 : 0);
    }

    [Fact]
    public async Task An_unmerged_close_is_its_own_event()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "pull_request", Labeled("closed", "x", "maintainer"));

        bus.Of<ForgeWebhookMessage<PullRequestClosed>>().Should().ContainSingle().Which.Event.Should().Be(new PullRequestClosed(RepositoryId, 7));
    }

    [Fact]
    public async Task Check_deliveries_cost_nothing_while_nothing_is_queued()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "check_run", CheckRun("completed", 15368));

        bus.Messages.Should().BeEmpty();
    }

    private static string CheckRun(string action, long appId) => $$$"""
        {"action":"{{{action}}}","check_run":{"head_sha":"{{{Sha}}}","app":{"id":{{{appId}}}}},"repository":{{{Repo}}}}
        """;

    [Fact]
    public async Task While_busy_checks_and_runs_are_raised_but_the_Apps_own_check_run_is_not()
    {
        var store = Store;
        await SeedAsync(store, busy: true);

        var other = await DeliverAsync(Services, "check_run", CheckRun("completed", 15368));
        var ours = await DeliverAsync(Services, "check_run", CheckRun("created", AppId));
        var status = await DeliverAsync(Services, "status", $$$"""{"sha":"{{{Sha}}}","state":"success","context":"ci/x","repository":{{{Repo}}}}""");
        // The dispatched regenerate run's sender is the App itself; that one is the point, never dropped.
        var run = await DeliverAsync(Services, "workflow_run", $$$"""
            {"action":"completed","workflow_run":{"id":9001,"head_sha":"{{{Sha}}}","conclusion":"success"},"repository":{{{Repo}}},
             "sender":{"login":"coveragedevelopment[bot]","type":"Bot"}}
            """);
        var review = await DeliverAsync(Services, "pull_request_review", $$$"""{"action":"submitted","pull_request":{"number":7},"repository":{{{Repo}}}}""");

        other.Of<ForgeWebhookMessage<CommitChecksChanged>>().Should().ContainSingle().Which.Event.Sha.Should().Be(Sha);
        ours.Messages.Should().BeEmpty("the queue's own check run would wake the queue about itself");
        status.Of<ForgeWebhookMessage<CommitChecksChanged>>().Should().ContainSingle();
        run.Of<ForgeWebhookMessage<CiRunCompleted>>().Should().ContainSingle().Which.Event.Should().Be(new CiRunCompleted(RepositoryId, 9001, Sha, "success"));
        review.Of<ForgeWebhookMessage<PullRequestReviewed>>().Should().ContainSingle();
    }

    /// <summary>
    /// A finished run that asked the server for version tags is raised whether or not the queue is busy, for the comment
    /// naming what it published; any other run is not.
    /// </summary>
    [Fact]
    public async Task A_finished_versioning_run_is_raised_while_idle_and_another_run_is_not()
    {
        var store = Store;
        await SeedAsync(store, busy: false);
        using (var session = store.OpenSession())
        {
            await session.StoreAsync(new Entities.VersioningRun { Repository = RepositoryId, RunId = 9001, RunAttempt = 2 },
                Entities.VersioningRun.DocumentId(EForgeProvider.GitHub, MergeQueueHarness.RepoGitHubId, 9001, 2));
            await session.SaveChangesAsync();
        }
        static string Run(long id) => $$$"""
            {"action":"completed","workflow_run":{"id":{{{id}}},"run_attempt":2,"head_sha":"{{{Sha}}}","conclusion":"success",
             "html_url":"https://github.com/acme/widget/actions/runs/{{{id}}}"},"repository":{{{Repo}}}}
            """;

        var versioning = await DeliverAsync(Services, "workflow_run", Run(9001));
        var other = await DeliverAsync(Services, "workflow_run", Run(9002));

        versioning.Of<ForgeWebhookMessage<VersioningRunCompleted>>().Should().ContainSingle().Which.Event
            .Should().Be(new VersioningRunCompleted(RepositoryId, 9001, 2, "success", "https://github.com/acme/widget/actions/runs/9001"));
        versioning.Of<ForgeWebhookMessage<CiRunCompleted>>().Should().BeEmpty("the queue is idle");
        other.Messages.Should().BeEmpty();
    }

    /// <summary>
    /// Automatic releases (docs/automatic_releases_PRD.md D4–D6): a finished run of the followed workflow wakes the check,
    /// on the default branch or on a line whose release run is awaited, with the queue idle. Nothing else does.
    /// </summary>
    [Theory]
    [InlineData("the default branch", true, "release.yml", "master", "push", null)]
    [InlineData("a line whose release run is awaited", true, "release.yml", "release/dotnet-11.x", "push", null)]
    [InlineData("a path with its ref", true, "release.yml@refs/heads/master", "master", "workflow_dispatch", null)]
    [InlineData("a line nothing waits for", false, "release.yml", "release/angular-22.x", "push", null)]
    [InlineData("another workflow", false, "ci.yml", "master", "push", null)]
    [InlineData("another branch", false, "release.yml", "feature/x", "push", null)]
    [InlineData("a pull request from the same branch name", false, "release.yml", "master", "pull_request", null)]
    [InlineData("a fork's own master", false, "release.yml", "master", "push", 999L)]
    public async Task A_finished_run_of_the_followed_workflow_wakes_an_automatic_release(string what, bool raised, string file, string branch, string cause, long? head)
    {
        var store = Store;
        await SeedAsync(store, busy: false);
        using (var session = store.OpenSession())
        {
            await session.StoreAsync(new Entities.AutomaticRelease
            {
                Repository = RepositoryId, Workflow = "release.yml", Promotions = [new Entities.AutomaticReleasePromotion { Branch = "release/dotnet-11.x", Commit = Sha, Source = Sha }],
            }, Entities.AutomaticRelease.DocumentId(RepositoryId));
            await session.SaveChangesAsync();
        }

        var bus = await DeliverAsync(Services, "workflow_run", ReleaseRun(file, branch, cause, head));

        bus.Of<ForgeWebhookMessage<ReleaseWorkflowRunCompleted>>().Select(m => m.Event)
            .Should().Equal(raised ? [new ReleaseWorkflowRunCompleted(RepositoryId, 9001, 2)] : [], what);
    }

    [Fact]
    public async Task A_repository_that_does_not_release_by_itself_raises_nothing_for_its_runs()
    {
        await SeedAsync(Store, busy: false);

        (await DeliverAsync(Services, "workflow_run", ReleaseRun("release.yml", "master", "push", null))).Messages.Should().BeEmpty();
    }

    private static string ReleaseRun(string file, string branch, string cause, long? head) => $$$"""
        {"action":"completed","workflow_run":{"id":9001,"run_attempt":2,"head_sha":"{{{Sha}}}","head_branch":"{{{branch}}}","event":"{{{cause}}}",
         "path":".github/workflows/{{{file}}}","conclusion":"success","head_repository":{"id":{{{head ?? MergeQueueHarness.RepoGitHubId}}}}},
         "repository":{"id":{{{MergeQueueHarness.RepoGitHubId}}},"full_name":"acme/widget","default_branch":"master"}}
        """;

    [Fact]
    public async Task A_finished_run_is_raised_while_a_backport_waits_for_its_regeneration()
    {
        // #570 M6: the queue is idle, but a backport waits for its line's regenerate run.
        var store = Store;
        await SeedAsync(store, busy: false);
        using (var session = store.OpenSession())
        {
            await session.StoreAsync(new Entities.BackportRegenerations { Pending = [new Entities.BackportRegeneration { Head = "backport/7-8.x" }] },
                Entities.BackportRegenerations.ForRepository(RepositoryId));
            await session.SaveChangesAsync();
        }

        var run = await DeliverAsync(Services, "workflow_run", $$$"""
            {"action":"completed","workflow_run":{"id":9001,"head_sha":"{{{Sha}}}","conclusion":"success"},"repository":{{{Repo}}}}
            """);
        var check = await DeliverAsync(Services, "status", $$$"""{"sha":"{{{Sha}}}","state":"success","context":"ci/x","repository":{{{Repo}}}}""");

        run.Of<ForgeWebhookMessage<CiRunCompleted>>().Should().ContainSingle();
        check.Of<ForgeWebhookMessage<CommitChecksChanged>>().Should().BeEmpty("a backport waits for runs only");
    }

    // ── The checks a repository has seen (§11 D108 (a)) ──────────────────────────────────────────────

    private static string NamedCheckRun(string name, long appId, string slug = "gitguardian") => $$$"""
        {"action":"completed","check_run":{"name":"{{{name}}}","head_sha":"{{{Sha}}}","status":"completed","conclusion":"failure",
         "app":{"id":{{{appId}}},"slug":"{{{slug}}}"}},"repository":{{{Repo}}}}
        """;

    /// <summary>
    /// A check that reports is a name the exclusion lists may pick, whether or not anything is queued: the hook sits before
    /// the busy filter. Its outcome does not matter (a failing scanner is exactly what one wants to exclude).
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Another_Apps_check_run_and_a_status_are_reported_whatever_is_queued(bool busy)
    {
        var store = Store;
        await SeedAsync(store, busy);

        var run = await DeliverAsync(Services, "check_run", NamedCheckRun("GitGuardian Security Checks", 15368));
        var status = await DeliverAsync(Services, "status", $$$"""{"sha":"{{{Sha}}}","state":"error","context":"ci/legacy","repository":{{{Repo}}}}""");

        run.Of<ForgeWebhookMessage<CheckReported>>().Should().ContainSingle().Which.Event
            .Should().Be(new CheckReported(RepositoryId, "GitGuardian Security Checks", EForgeCheckKind.CheckRun, "gitguardian", AppId: 15368));
        status.Of<ForgeWebhookMessage<CheckReported>>().Should().ContainSingle().Which.Event
            .Should().Be(new CheckReported(RepositoryId, "ci/legacy", EForgeCheckKind.Status, null));
    }

    /// <summary>
    /// A check run GitHub lists against a pull request is one a ruleset may require (#554); without one listed (the run
    /// above, a push to the default branch) it is not.
    /// </summary>
    [Fact]
    public async Task A_check_run_on_a_pull_request_is_reported_as_seen_on_one()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var run = await DeliverAsync(Services, "check_run", $$$"""
            {"action":"completed","check_run":{"name":"tests","head_sha":"{{{Sha}}}","status":"completed","conclusion":"success",
             "app":{"id":15368,"slug":"github-actions"},"pull_requests":[{"number":7}]},"repository":{{{Repo}}}}
            """);

        run.Of<ForgeWebhookMessage<CheckReported>>().Should().ContainSingle().Which.Event
            .Should().Be(new CheckReported(RepositoryId, "tests", EForgeCheckKind.CheckRun, "github-actions", OnPullRequest: true, AppId: 15368),
                "the App's id is what a ruleset pins the check to (#714 Dec4)");
    }

    [Fact]
    public async Task The_Apps_own_check_runs_and_a_check_suite_report_no_check()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var ours = await DeliverAsync(Services, "check_run", NamedCheckRun("coverage/project", AppId, "coveragedevelopment"));
        var suite = await DeliverAsync(Services, "check_suite", $$$"""
            {"action":"completed","check_suite":{"head_sha":"{{{Sha}}}","app":{"id":15368,"slug":"gitguardian"}},"repository":{{{Repo}}}}
            """);

        ours.Of<ForgeWebhookMessage<CheckReported>>().Should().BeEmpty("the App's own runs stay filtered (D108)");
        suite.Of<ForgeWebhookMessage<CheckReported>>().Should().BeEmpty("a suite names no check");
    }

    /// <summary>A known name is raised again only once a day: a delivery per check run must not rewrite the repository.</summary>
    [Fact]
    public async Task A_check_known_and_fresh_is_not_reported_again_but_a_stale_one_is()
    {
        var store = Store;
        await SeedAsync(store, busy: false);
        using (var session = store.OpenSession())
        {
            var repository = await session.LoadAsync<Entities.Repository>(RepositoryId);
            // Known down to the App's id (#714 Dec4): a known check without it is raised once more to fill it in.
            repository.KnownChecks =
            [
                new ForgeCheck
                {
                    Id = "fresh",
                    Name = "fresh",
                    Kind = EForgeCheckKind.CheckRun,
                    AppSlug = "gitguardian",
                    AppId = 15368,
                    LastSeenUtc = DateTime.UtcNow.AddHours(-1),
                },
                new ForgeCheck
                {
                    Id = "stale",
                    Name = "stale",
                    Kind = EForgeCheckKind.CheckRun,
                    AppSlug = "gitguardian",
                    AppId = 15368,
                    LastSeenUtc = DateTime.UtcNow.AddDays(-2),
                },
            ];
            await session.SaveChangesAsync();
        }

        var fresh = await DeliverAsync(Services, "check_run", NamedCheckRun("fresh", 15368));
        var stale = await DeliverAsync(Services, "check_run", NamedCheckRun("stale", 15368));

        fresh.Of<ForgeWebhookMessage<CheckReported>>().Should().BeEmpty();
        stale.Of<ForgeWebhookMessage<CheckReported>>().Should().ContainSingle().Which.Event.Name.Should().Be("stale");
    }

    // ── The button on the queue's own check (§0 O30) ─────────────────────────────────────────────────

    /// <summary>A click on a check run's button: GitHub's <c>check_run</c> <c>requested_action</c>, sent to the App that made the run.</summary>
    private static string Click(
        string identifier = "mq-enqueue", long appId = AppId, string sender = "maintainer", string senderType = "User",
        string name = "Merge queue", string? externalId = "7", string pullRequests = "[]") => $$$"""
        {"action":"requested_action","requested_action":{"identifier":"{{{identifier}}}"},
         "check_run":{"id":42,"name":"{{{name}}}","head_sha":"{{{Sha}}}","status":"completed","conclusion":"neutral",
          "external_id":{{{(externalId is null ? "null" : $"\"{externalId}\"")}}},"app":{"id":{{{appId}}},"slug":"coveragedevelopment"},
          "pull_requests":{{{pullRequests}}}},
         "repository":{{{Repo}}},"sender":{"login":"{{{sender}}}","type":"{{{senderType}}}"}}
        """;

    /// <summary>
    /// The click comes from the App's own check run, which the self-echo filter drops for every other check delivery, and
    /// the busy filter drops check deliveries while nothing is queued: both must let it through, for "Add to merge queue"
    /// (§0 O30) and for "Remove from queue" (§0 O32) alike. A fork's check run lists no pull request on GitHub, so the run's
    /// <c>external_id</c>, which the queue writes, names it.
    /// </summary>
    [Theory]
    [InlineData("mq-enqueue", EMergeQueueCommand.Enqueue, false)]
    [InlineData("mq-enqueue", EMergeQueueCommand.Enqueue, true)]
    [InlineData("mq-dequeue", EMergeQueueCommand.Dequeue, false)]
    [InlineData("mq-dequeue", EMergeQueueCommand.Dequeue, true)]
    public async Task A_click_on_a_queue_check_button_is_the_clickers_command_whatever_is_queued(string identifier, EMergeQueueCommand command, bool busy)
    {
        var store = Store;
        await SeedAsync(store, busy);

        var bus = await DeliverAsync(Services, "check_run", Click(identifier));

        bus.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().ContainSingle().Which.Event
            .Should().Be(new MergeQueueCommandIssued(RepositoryId, 7, command, "maintainer", EMergeQueueCommandSource.Check));
        bus.Messages.Should().HaveCount(1, "a click is a command, not a change of the commit's checks");
    }

    // #693 D12: the "PR title" check's buttons are the clicker's choice of type, raised whatever the queue holds.
    [Theory]
    [InlineData("title-feat", true)]
    [InlineData("title-skip", true)]
    [InlineData("mq-enqueue", false)]
    public async Task A_click_on_a_title_check_button_is_the_clickers_choice_of_type(string identifier, bool raised)
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "check_run", Click(identifier, name: PrTitleCheck.Name));

        if (raised)
            bus.Of<ForgeWebhookMessage<PullRequestTypeChosen>>().Should().ContainSingle().Which.Event
                .Should().Be(new PullRequestTypeChosen(RepositoryId, 7, identifier, "maintainer"));
        else
            bus.Messages.Should().BeEmpty("the queue's button on the title check is no command");
    }

    [Fact]
    public async Task A_click_on_a_check_without_an_external_id_names_the_one_pull_request_GitHub_lists()
    {
        var store = Store;
        await SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "check_run", Click(externalId: null,
            pullRequests: $$$"""[{"url":"https://api.github.com/repos/acme/widget/pulls/7","id":1,"number":7,"head":{"ref":"feature","sha":"{{{Sha}}}"}}]"""));

        bus.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().ContainSingle().Which.Event.Number.Should().Be(7);
    }

    [Theory]
    [InlineData("another button", "mq-other", AppId, "maintainer", "User", "Merge queue", "7")]
    [InlineData("another App's check", "mq-enqueue", 15368L, "maintainer", "User", "Merge queue", "7")]
    [InlineData("a bot's click", "mq-enqueue", AppId, "renovate[bot]", "Bot", "Merge queue", "7")]
    [InlineData("another check of ours", "mq-enqueue", AppId, "maintainer", "User", "coverage/project", "7")]
    [InlineData("no pull request", "mq-enqueue", AppId, "maintainer", "User", "Merge queue", null)]
    public async Task A_click_that_is_not_the_queues_enqueue_raises_nothing(string what, string identifier, long appId, string sender, string senderType, string name, string? externalId)
    {
        var store = Store;
        await SeedAsync(store, busy: true);

        var bus = await DeliverAsync(Services, "check_run", Click(identifier, appId, sender, senderType, name, externalId));

        bus.Messages.Should().BeEmpty(what);
    }

    [Fact]
    public async Task An_unknown_repository_raises_nothing()
    {
        var store = Store;

        var bus = await DeliverAsync(Services, "pull_request", Labeled("labeled", "merge-queue", "maintainer"));

        bus.Messages.Should().BeEmpty();
    }

    // ── The forward onto the saga's lane ─────────────────────────────────────────────────────────────

    private static async Task<RecordingMessageBus> ForwardAsync<TEvent>(ISparkStore store, TEvent evt) where TEvent : class, IForgeEvent
    {
        var bus = new RecordingMessageBus();
        using var session = store.OpenSession();
        var recipient = new MergeQueueEventsRecipient(session, bus);
        await ((MintPlayer.Spark.Messaging.Abstractions.IRecipient<ForgeWebhookMessage<TEvent>>)recipient).HandleAsync(new ForgeWebhookMessage<TEvent>(EForgeProvider.GitHub, evt));
        return bus;
    }

    /// <remarks>
    /// Any other pull request's update is an offer (§0 O30): whether the repository has a queue at all is only known after
    /// reading <c>coverage.yml</c> on the default branch, which the saga does.
    /// </remarks>
    [Fact]
    public async Task A_queued_pull_requests_update_is_a_head_push_any_other_an_offer_and_a_base_counts_only_for_a_busy_lane()
    {
        var store = Store;
        await SeedAsync(store, busy: true);

        var queued = await ForwardAsync(store, new PullRequestUpdated(RepositoryId, 7, Sha, "feature", "master", "b", null, false, false));
        var other = await ForwardAsync(store, new PullRequestUpdated(RepositoryId, 8, Sha, "feature", "master", "b", null, false, false));
        var baseMoved = await ForwardAsync(store, new BranchCommitPushed(RepositoryId, "master", Sha, null, null));
        var queueBranch = await ForwardAsync(store, new BranchCommitPushed(RepositoryId, "mq/master/pr-7", Sha, null, null));
        var otherBranch = await ForwardAsync(store, new BranchCommitPushed(RepositoryId, "develop", Sha, null, null));

        queued.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which.Kind.Should().Be(EMergeQueueSignal.HeadPushed);
        var offer = other.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which;
        offer.Kind.Should().Be(EMergeQueueSignal.Offer);
        offer.Number.Should().Be(8);
        offer.Sha.Should().Be(Sha);
        baseMoved.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which.Branch.Should().Be("master");
        queueBranch.Messages.Should().BeEmpty();
        otherBranch.Messages.Should().BeEmpty();
    }

    /// <summary>§0 D94: the merged event's merge commit rides on the signal, for an entry the event completes.</summary>
    [Fact]
    public async Task A_merged_pull_request_forwards_its_merge_commit()
    {
        var store = Store;
        await SeedAsync(store, busy: true);

        var bus = await ForwardAsync(store, new PullRequestMerged(RepositoryId, 7, "feature", true, Sha));

        var signal = bus.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which;
        signal.Kind.Should().Be(EMergeQueueSignal.Merged);
        signal.Number.Should().Be(7);
        signal.Sha.Should().Be(Sha);
    }

    [Fact]
    public async Task A_close_a_review_a_run_and_a_check_reach_the_saga_only_while_something_is_queued()
    {
        var store = Store;
        await SeedAsync(store, busy: true);

        var closed = await ForwardAsync(store, new PullRequestClosed(RepositoryId, 7));
        var reviewed = await ForwardAsync(store, new PullRequestReviewed(RepositoryId, 7));
        var run = await ForwardAsync(store, new CiRunCompleted(RepositoryId, 99, Sha, "success"));
        var checks = await ForwardAsync(store, new CommitChecksChanged(RepositoryId, Sha));
        // Pull request 8 has no entry: its close and its review are nobody's business.
        var otherClosed = await ForwardAsync(store, new PullRequestClosed(RepositoryId, 8));
        var otherReviewed = await ForwardAsync(store, new PullRequestReviewed(RepositoryId, 8));

        closed.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which.Kind.Should().Be(EMergeQueueSignal.Closed);
        reviewed.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which.Kind.Should().Be(EMergeQueueSignal.Reviewed);
        var runSignal = run.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which;
        (runSignal.Kind, runSignal.RunId, runSignal.Sha).Should().Be((EMergeQueueSignal.RunCompleted, 99L, Sha));
        checks.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which.Kind.Should().Be(EMergeQueueSignal.ChecksChanged);
        otherClosed.Messages.Should().BeEmpty();
        otherReviewed.Messages.Should().BeEmpty();
    }

    [Fact]
    public async Task Nothing_but_a_command_is_forwarded_for_an_idle_repository_or_a_finished_entry()
    {
        var store = Store;
        await SeedAsync(store, busy: false);
        using (var session = store.OpenSession())
        {
            await session.StoreAsync(new MergeQueueEntry { Repository = RepositoryId, Number = 7, State = EMergeQueueEntryState.Merged },
                MergeQueueEntry.DocumentId(RepositoryId, 7));
            await session.SaveChangesAsync();
        }

        var forwarded = new[]
        {
            await ForwardAsync(store, new PullRequestClosed(RepositoryId, 7)),
            await ForwardAsync(store, new PullRequestMerged(RepositoryId, 7, "feature", true, Sha)),
            await ForwardAsync(store, new PullRequestReviewed(RepositoryId, 7)),
            await ForwardAsync(store, new CiRunCompleted(RepositoryId, 99, Sha, "success")),
            await ForwardAsync(store, new CommitChecksChanged(RepositoryId, Sha)),
            await ForwardAsync(store, new BranchCommitPushed(RepositoryId, "master", Sha, null, null)),
        };

        forwarded.SelectMany(bus => bus.Messages).Should().BeEmpty();
    }

    [Fact]
    public async Task The_sagas_lane_hands_every_step_and_signal_to_the_engine()
    {
        var engine = Substitute.For<IMergeQueueEngine>();
        var recipient = new MergeQueueRecipient(engine);
        var step = new MergeQueueStepMessage { EntryId = MergeQueueEntry.DocumentId(RepositoryId, 7), Run = 1, Generation = 1, Step = default };
        var signal = new MergeQueueSignalMessage { RepositoryId = RepositoryId, Kind = EMergeQueueSignal.Closed, Number = 7 };

        await recipient.HandleAsync(step);
        await recipient.HandleAsync(signal);

        await engine.Received(1).HandleStepAsync(step, Arg.Any<CancellationToken>());
        await engine.Received(1).HandleSignalAsync(signal, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task A_command_is_always_forwarded_with_its_actor()
    {
        var store = Store;

        var bus = await ForwardAsync(store, new MergeQueueCommandIssued(RepositoryId, 7, EMergeQueueCommand.Enqueue, "maintainer", EMergeQueueCommandSource.Button));

        var signal = bus.Of<MergeQueueSignalMessage>().Should().ContainSingle().Which;
        signal.Kind.Should().Be(EMergeQueueSignal.Command);
        signal.Actor.Should().Be("maintainer");
        signal.Source.Should().Be(EMergeQueueCommandSource.Button);
    }
}

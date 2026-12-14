using MintPlayer.Spark.Abstractions.Storage;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.LookupReferences;
using CodeCoverage.Recipients;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Webhooks.GitHub.Messages;
using NSubstitute;
using Octokit.Webhooks;
using CodeCoverage.Tests;
using Xunit;

namespace CodeCoverage.Tests.Recipients;

/// <summary>
/// The webhook handler had no tests at all, and the defect that prompted these
/// is invisible to inspection of either writer on its own: push and
/// pull_request both wrote <c>Commit.ParentSha</c>, meaning different things,
/// and webhook delivery is unordered — so what the field meant depended on
/// which event GitHub happened to deliver last.
///
/// Events are fed as raw JSON, which is the real seam: the recipient
/// deserializes <c>EventJson</c> itself, so this exercises the same path
/// production does, including Octokit's converters.
/// </summary>
public class GitHubEventsRecipientTests : CoverageTest
{
    private const long RepoId = 555;
    private const string HeadSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private const string BaseSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    private const string PreviousTip = "cccccccccccccccccccccccccccccccccccccccc";

    /// <summary>Captures broadcasts so tests can assert what the webhook enqueued.</summary>
    private sealed class RecordingMessageBus : MintPlayer.Spark.Messaging.Abstractions.IMessageBus
    {
        // Routes the options overload onto the three this fake records, so it sees every publish.
        public Task BroadcastAsync<TMessage>(TMessage message, MintPlayer.Spark.Messaging.Abstractions.BroadcastOptions options, CancellationToken cancellationToken = default)
            => options.DeduplicationKey is { } key ? BroadcastOnceAsync(message, key, cancellationToken)
             : options.Delay is { } delay ? DelayBroadcastAsync(message, delay, cancellationToken)
             : BroadcastAsync(message, cancellationToken);

        public List<object> Messages { get; } = [];

        public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default)
        {
            Messages.Add(message!);
            return Task.CompletedTask;
        }

        public List<string> DeduplicationKeys { get; } = [];

        public IEnumerable<T> Of<T>() => Messages.OfType<T>();

        public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default)
        {
            DeduplicationKeys.Add(deduplicationKey);
            Messages.Add(message!);
            return Task.CompletedTask;
        }

        public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default)
        {
            Messages.Add(message!);
            return Task.CompletedTask;
        }
    }

    private GitHubEventsRecipient CreateRecipient(ISparkSession session)
        => CreateRecipient(session, out _);

    /// <summary>
    /// Overload that hands back the bus, so a test can assert what the webhook
    /// enqueued rather than only what it persisted. The absence of this was a
    /// real gap: the publish-on-open broadcast shipped with no test proving the
    /// webhook emits it at all.
    /// </summary>
    private GitHubEventsRecipient CreateRecipient(ISparkSession session, out RecordingMessageBus bus)
        => CreateRecipient(session, out bus, out _);

    /// <summary>
    /// Overload that also hands back the installation service, so a test can assert which branches
    /// were deleted and make the delete fail the way GitHub does.
    /// </summary>
    /// <remarks>
    /// The recording service existed before any test read it — it was added only so the class would
    /// construct once the recipient started injecting it. Handing it back is what turns it from a
    /// stub into coverage.
    /// </remarks>
    private GitHubEventsRecipient CreateRecipient(
        ISparkSession session, out RecordingMessageBus bus, out RecordingInstallationService installer)
    {
        bus = new RecordingMessageBus();
        installer = new RecordingInstallationService();
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.None));
        AddAppSession(services, session);
        services.AddSingleton<MintPlayer.Spark.Messaging.Abstractions.IMessageBus>(bus);
        // Required since branch deletion landed: the recipient [Inject]s it, so without a
        // registration every test in this class fails at construction — which is how the feature
        // originally shipped, having no tests of its own.
        services.AddSingleton<MintPlayer.Spark.Webhooks.GitHub.Services.IGitHubInstallationService>(installer);
        services.AddSingleton<CodeCoverage.Services.IGitHubIndexQueries, CodeCoverage.Services.GitHubIndexQueries>();
        services.AddScoped<GitHubEventsRecipient>();
        return services.BuildServiceProvider().GetRequiredService<GitHubEventsRecipient>();
    }

    /// <summary>
    /// Runs the neutral half of the pipeline over whatever the GitHub half broadcast.
    /// </summary>
    /// <remarks>
    /// M8b split one recipient into two: GitHub normalises its payload and publishes a neutral
    /// event, and <see cref="ForgeEventsRecipient"/> does the domain work. Tests that assert on the
    /// resulting <c>Commit</c> document therefore span both halves — and that is worth keeping
    /// rather than splitting into "broadcast happened" and "document written", because the thing
    /// worth protecting is that the two <em>compose</em>. A normaliser that emits a well-formed
    /// event nobody acts on would pass two narrower tests and still be broken.
    /// </remarks>
    private async Task<CodeCoverage.Tests.Services.ScriptedDiffService> DeliverForgeEventsAsync(
        ISparkSession session, RecordingMessageBus bus,
        CodeCoverage.Tests.Services.ScriptedDiffService? forge = null)
    {
        forge ??= new CodeCoverage.Tests.Services.ScriptedDiffService();
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.SetMinimumLevel(LogLevel.None));
        AddAppSession(services, session);
        services.AddSingleton<MintPlayer.Spark.Messaging.Abstractions.IMessageBus>(bus);
        // Branch deletion is forge work now, so the neutral recipient resolves an integration for
        // it. The scripted forge is its own resolver, and records what it was asked to delete.
        services.AddSingleton<IForgeIntegration>(forge);
        services.AddSingleton<IForgeIntegrationResolver>(forge);
        services.AddScoped<ForgeEventsRecipient>();
        var recipient = services.BuildServiceProvider().GetRequiredService<ForgeEventsRecipient>();

        // Snapshot first: a handler may broadcast again (the pending-comment message), and
        // iterating the live list while it grows would throw.
        foreach (var message in bus.Messages.ToArray())
        {
            switch (message)
            {
                case ForgeWebhookMessage<BranchCommitPushed> push:
                    await recipient.HandleAsync(push);
                    break;
                case ForgeWebhookMessage<PullRequestUpdated> pr:
                    await recipient.HandleAsync(pr);
                    break;
                case ForgeWebhookMessage<PullRequestMerged> merged:
                    await recipient.HandleAsync(merged);
                    break;
            }
        }

        return forge;
    }

    /// <summary>
    /// Records the ref-delete calls the recipient makes, and can be told to fail like GitHub does.
    /// </summary>
    private sealed class RecordingInstallationService : MintPlayer.Spark.Webhooks.GitHub.Services.IGitHubInstallationService
    {
        public List<string> Deleted { get; } = [];
        public Exception? DeleteThrows { get; set; }

        public Task<Octokit.IGitHubClient> CreateInstallationClientAsync(long installationId)
        {
            var reference = Substitute.For<Octokit.IReferencesClient>();
            reference
                .When(r => r.Delete(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>()))
                .Do(call =>
                {
                    if (DeleteThrows is not null) throw DeleteThrows;
                    Deleted.Add($"{call.ArgAt<string>(0)}/{call.ArgAt<string>(1)}:{call.ArgAt<string>(2)}");
                });

            var git = Substitute.For<Octokit.IGitDatabaseClient>();
            git.Reference.Returns(reference);

            var client = Substitute.For<Octokit.IGitHubClient>();
            client.Git.Returns(git);
            return Task.FromResult(client);
        }

        public Task<Octokit.IGitHubClient> CreateAppClientAsync() => throw new NotSupportedException();

        public Task<Octokit.GraphQL.Connection> CreateGraphQLConnectionAsync(
            long installationId, MintPlayer.Spark.Webhooks.GitHub.Services.EClientType clientType)
            => throw new NotSupportedException();
    }

    private static GitHubWebhookMessage Message(string eventType, string json) => new()
    {
        Headers = new WebhookHeaders(),
        InstallationId = 1,
        RepositoryFullName = "acme/widgets",
        EventType = eventType,
        EventJson = json,
    };

    // Octokit's models declare most of the payload required, so these mirror a
    // real delivery rather than the handful of fields the handler reads.
    private const string UserJson = """
        {
          "login": "acme", "id": 99, "node_id": "U_1", "type": "Organization",
          "avatar_url": "https://avatars.example/u/99",
          "gravatar_id": "", "url": "https://api.github.com/users/acme",
          "html_url": "https://github.com/acme",
          "followers_url": "https://api.github.com/users/acme/followers",
          "following_url": "https://api.github.com/users/acme/following{/other_user}",
          "gists_url": "https://api.github.com/users/acme/gists{/gist_id}",
          "starred_url": "https://api.github.com/users/acme/starred{/owner}{/repo}",
          "subscriptions_url": "https://api.github.com/users/acme/subscriptions",
          "organizations_url": "https://api.github.com/users/acme/orgs",
          "repos_url": "https://api.github.com/users/acme/repos",
          "events_url": "https://api.github.com/users/acme/events{/privacy}",
          "received_events_url": "https://api.github.com/users/acme/received_events",
          "site_admin": false
        }
        """;

    private static readonly string RepositoryJson = $$"""
        {
          "id": {{RepoId}}, "node_id": "R_1", "name": "widgets", "full_name": "acme/widgets",
          "private": false, "owner": {{UserJson}},
          "html_url": "https://github.com/acme/widgets",
          "description": null, "fork": false,
          "url": "https://api.github.com/repos/acme/widgets",
          "created_at": "2026-01-01T00:00:00Z",
          "updated_at": "2026-01-01T00:00:00Z",
          "pushed_at": "2026-01-01T00:00:00Z",
          "git_url": "git://github.com/acme/widgets.git",
          "ssh_url": "git@github.com:acme/widgets.git",
          "clone_url": "https://github.com/acme/widgets.git",
          "svn_url": "https://github.com/acme/widgets",
          "homepage": null, "size": 1, "stargazers_count": 0, "watchers_count": 0,
          "language": null, "has_issues": true, "has_projects": true, "has_downloads": true,
          "has_wiki": true, "has_pages": false, "forks_count": 0, "mirror_url": null,
          "archived": false, "disabled": false, "open_issues_count": 0, "license": null,
          "allow_forking": true, "is_template": false, "topics": [], "visibility": "public",
          "forks": 0, "open_issues": 0, "watchers": 0, "default_branch": "master"
        }
        """;

    private static string PushJson(string after, string before) => $$"""
        {
          "ref": "refs/heads/master",
          "before": "{{before}}",
          "after": "{{after}}",
          "created": false, "deleted": false, "forced": false,
          "base_ref": null,
          "compare": "https://github.com/acme/widgets/compare/x...y",
          "commits": [],
          "repository": {{RepositoryJson}},
          "pusher": { "name": "acme", "email": "acme@example.com" },
          "sender": {{UserJson}},
          "head_commit": {
            "id": "{{after}}", "tree_id": "t1", "distinct": true,
            "message": "a commit", "timestamp": "2026-08-18T09:00:00Z",
            "url": "https://github.com/acme/widgets/commit/{{after}}",
            "author": { "name": "Ada", "email": "ada@example.com" },
            "committer": { "name": "Ada", "email": "ada@example.com" },
            "added": [], "removed": [], "modified": []
          }
        }
        """;

    /// <summary>
    /// A fork's repository node — same shape, different <c>id</c>, which is the only thing
    /// <c>DeleteHeadBranchIfEnabled</c> compares (<c>headRepo.Id != baseRepo.Id</c>).
    /// </summary>
    private const long ForkRepoId = 556;

    private static readonly string ForkRepositoryJson =
        RepositoryJson.Replace($"\"id\": {RepoId},", $"\"id\": {ForkRepoId},")
                      .Replace("\"full_name\": \"acme/widgets\"", "\"full_name\": \"contributor/widgets\"");

    /// <param name="merged">
    /// Drives <c>merged</c>/<c>merged_at</c>/<c>state</c> together. They have to move as one: the
    /// branch-deletion gate tests <c>action == "closed" &amp;&amp; PullRequest.Merged == true</c>, and a
    /// payload claiming <c>merged: true</c> while still <c>state: "open"</c> is not a shape GitHub
    /// ever sends.
    /// </param>
    /// <param name="headFromFork">
    /// Puts the head branch in a different repository, so the fork arm can be exercised.
    /// </param>
    /// <remarks>
    /// ⚠️ The <c>installation</c> node is not decoration. <c>DeleteHeadBranchIfEnabled</c> returns
    /// early when <c>evt.Installation?.Id</c> is null, so without it every branch-deletion test
    /// would pass while asserting on an empty list — proving nothing. That arm is real and is
    /// covered by its own fact below.
    /// </remarks>
    private static string PullRequestJson(
        string headSha, string baseSha, string action = "opened",
        bool merged = false, bool headFromFork = false, string? changes = null, string labels = "[]") => $$"""
        {
          "action": "{{action}}",
          {{(action == "synchronize" ? $"\"before\": \"{HeadSha}\", \"after\": \"{headSha}\"," : "")}}
          {{(changes is null ? "" : $"\"changes\": {changes},")}}
          "number": 42,
          "installation": { "id": 1, "node_id": "MDIzOkludGVncmF0aW9uSW5zdGFsbGF0aW9uMQ==" },
          "repository": {{RepositoryJson}},
          "sender": {{UserJson}},
          "pull_request": {
            "url": "https://api.github.com/repos/acme/widgets/pulls/42",
            "id": 1, "node_id": "PR_1", "number": 42,
            "html_url": "https://github.com/acme/widgets/pull/42",
            "diff_url": "https://github.com/acme/widgets/pull/42.diff",
            "patch_url": "https://github.com/acme/widgets/pull/42.patch",
            "issue_url": "https://api.github.com/repos/acme/widgets/issues/42",
            "commits_url": "https://api.github.com/repos/acme/widgets/pulls/42/commits",
            "review_comments_url": "https://api.github.com/repos/acme/widgets/pulls/42/comments",
            "review_comment_url": "https://api.github.com/repos/acme/widgets/pulls/comments{/number}",
            "comments_url": "https://api.github.com/repos/acme/widgets/issues/42/comments",
            "statuses_url": "https://api.github.com/repos/acme/widgets/statuses/{{headSha}}",
            "state": "{{(merged ? "closed" : "open")}}", "locked": false, "title": "Add a thing",
            "user": {{UserJson}}, "body": null,
            "created_at": "2026-08-18T09:00:00Z", "updated_at": "2026-08-18T09:00:00Z",
            "closed_at": {{(merged ? "\"2026-08-18T10:00:00Z\"" : "null")}},
            "merged_at": {{(merged ? "\"2026-08-18T10:00:00Z\"" : "null")}},
            "merge_commit_sha": {{(merged ? $"\"{BaseSha}\"" : "null")}},
            "assignee": null, "assignees": [], "requested_reviewers": [],
            "requested_teams": [], "labels": {{labels}}, "milestone": null,
            "draft": false, "author_association": "MEMBER", "active_lock_reason": null,
            "merged": {{(merged ? "true" : "false")}}, "mergeable": true, "rebaseable": true, "mergeable_state": "clean",
            "merged_by": null, "comments": 0, "review_comments": 0, "maintainer_can_modify": true,
            "commits": 1, "additions": 12, "deletions": 3, "changed_files": 2,
            "head": {
              "label": "acme:feature/thing", "ref": "feature/thing", "sha": "{{headSha}}",
              "user": {{UserJson}}, "repo": {{(headFromFork ? ForkRepositoryJson : RepositoryJson)}}
            },
            "base": {
              "label": "acme:master", "ref": "master", "sha": "{{baseSha}}",
              "user": {{UserJson}}, "repo": {{RepositoryJson}}
            },
            "_links": {
              "self": { "href": "https://api.github.com/repos/acme/widgets/pulls/42" },
              "html": { "href": "https://github.com/acme/widgets/pull/42" },
              "issue": { "href": "https://api.github.com/repos/acme/widgets/issues/42" },
              "comments": { "href": "https://api.github.com/repos/acme/widgets/issues/42/comments" },
              "review_comments": { "href": "https://api.github.com/repos/acme/widgets/pulls/42/comments" },
              "review_comment": { "href": "https://api.github.com/repos/acme/widgets/pulls/comments{/number}" },
              "commits": { "href": "https://api.github.com/repos/acme/widgets/pulls/42/commits" },
              "statuses": { "href": "https://api.github.com/repos/acme/widgets/statuses/{{headSha}}" }
            }
          }
        }
        """;

    private static async Task<Commit?> LoadCommit(ISparkSession session, string sha)
        => await session.LoadAsync<Commit>(Commit.DocumentId(EForgeProvider.GitHub, RepoId, sha));

    /// <summary>
    /// The publish-on-open trigger. Went to production untested on this side —
    /// the recipient that consumes the message was covered, but nothing proved
    /// the webhook emits it, and in production no comment appeared on either
    /// `opened` or `reopened`.
    /// </summary>
    [Theory]
    [InlineData("opened")]
    [InlineData("reopened")]
    public async Task Opening_or_reopening_a_pull_request_enqueues_the_pending_comment(string action)
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus)
            .HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, action)));
        // The pending comment is enqueued by the neutral handler now, not by the normaliser.
        await DeliverForgeEventsAsync(session, bus);

        var opens = bus.Messages.OfType<CodeCoverage.Feedback.OpenPullRequestCommentMessage>().ToList();
        opens.Should().ContainSingle();
        opens[0].PullRequestNumber.Should().Be(42);
        opens[0].HeadSha.Should().Be(HeadSha);
        opens[0].AuthorIsBot.Should().BeFalse();
    }

    /// <summary>#683 H5: a reopen is normalised with its head branch, so the dependency updater can close a rolling one again.</summary>
    [Theory]
    [InlineData("reopened", true)]
    [InlineData("opened", false)]
    [InlineData("synchronize", false)]
    public async Task Issue683_only_a_reopen_raises_PullRequestReopened_with_its_head_branch(string action, bool raised)
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus)
            .HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, action)));

        var reopened = bus.Messages.OfType<ForgeWebhookMessage<PullRequestReopened>>().ToList();
        if (raised)
            reopened.Should().ContainSingle().Which.Event.Should().Be(new PullRequestReopened(reopened[0].Event.RepositoryId, 42, "feature/thing"));
        else
            reopened.Should().BeEmpty();
    }

    /// <summary>
    /// `synchronize` is served by the finalize path, which edits the same
    /// comment with real numbers — a pending comment there would replace a good
    /// number with "waiting".
    /// </summary>
    [Fact]
    public async Task Synchronize_does_not_enqueue_a_pending_comment()
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus)
            .HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, "synchronize")));
        await DeliverForgeEventsAsync(session, bus);

        bus.Messages.OfType<CodeCoverage.Feedback.OpenPullRequestCommentMessage>().Should().BeEmpty();
    }

    /// <summary>
    /// A pull request marked ready, or retargeted, may have just become one the merge queue can take, so the queue offers
    /// its button again (merge-queue PRD §0 O30); a retarget also moves the base the coverage record keeps. A title or body
    /// edit changes neither, and a draft is never offered the button, so both raise nothing. Neither is a first open: no
    /// pending comment.
    /// </summary>
    [Theory]
    [InlineData("ready_for_review", null, true)]
    [InlineData("edited", """{"base":{"ref":{"from":"develop"},"sha":{"from":"cccccccccccccccccccccccccccccccccccccccc"}}}""", true)]
    [InlineData("edited", """{"title":{"from":"Add a thing (draft title)"}}""", false)]
    [InlineData("converted_to_draft", null, false)]
    public async Task Ready_for_review_and_a_retarget_are_pull_request_updates_and_other_edits_are_not(string action, string? changes, bool raised)
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus)
            .HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, action, changes: changes)));
        await DeliverForgeEventsAsync(session, bus);

        var updates = bus.Messages.OfType<ForgeWebhookMessage<PullRequestUpdated>>().Select(m => m.Event).ToList();
        if (!raised)
        {
            updates.Should().BeEmpty();
            return;
        }
        var update = updates.Should().ContainSingle().Which;
        update.Number.Should().Be(42);
        update.HeadSha.Should().Be(HeadSha);
        update.BaseRef.Should().Be("master");
        update.IsFirstOpen.Should().BeFalse();
        // The size labeller's upper bound (docs/coverage_pr_size_labels_PRD.md S2).
        update.Additions.Should().Be(12);
        update.Deletions.Should().Be(3);
        update.ChangedFiles.Should().Be(2);
        bus.Messages.OfType<CodeCoverage.Feedback.OpenPullRequestCommentMessage>().Should().BeEmpty();
    }

    /// <summary>
    /// Title correction (docs/coverage_package_versioning_PRD.md D14) hears an open, a reopen and a person's title or body
    /// edit. A base change alone is no reason to rewrite the title, and an edit of a repository we never stored mints nothing.
    /// </summary>
    [Fact]
    public async Task Opening_and_a_text_edit_describe_the_pull_request()
    {
        var store = Store;
        using var session = store.OpenSession();
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, "edited", changes: """{"title":{"from":"x"}}""")));
        bus.Messages.OfType<ForgeWebhookMessage<PullRequestDescribed>>().Should().BeEmpty();

        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, "opened")));
        await session.SaveChangesAsync();
        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, "edited", changes: """{"body":{"from":"x"}}""")));
        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, "edited", changes: """{"base":{"ref":{"from":"develop"}}}""")));

        bus.Messages.OfType<ForgeWebhookMessage<PullRequestDescribed>>().Select(m => m.Event.Number).Should().Equal(42, 42);
    }

    [Theory]
    [InlineData("""{"title":{"from":"x"}}""", """{"login":"octo","type":"User"}""", true)]
    [InlineData("""{"title":{"from":"x"}}""", """{"login":"mintplayer-coverage[bot]","type":"Bot"}""", false)]
    [InlineData("""{"body":{"from":"x"}}""", """{"login":"renovate[bot]","type":"User"}""", false)]
    [InlineData("""{"base":{"ref":{"from":"x"}}}""", """{"login":"octo","type":"User"}""", false)]
    public void Only_a_persons_title_or_body_edit_counts(string changes, string sender, bool counts)
        => GitHubEventsRecipient.TextEditedByHuman(Message("pull_request", $$"""{"action":"edited","changes":{{changes}},"sender":{{sender}}}"""))
            .Should().Be(counts);

    [Fact]
    public async Task A_pull_request_event_records_the_base_sha()
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus).HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha)));
        await DeliverForgeEventsAsync(session, bus);

        var commit = await LoadCommit(session, HeadSha);
        commit.Should().NotBeNull();
        commit!.ParentSha.Should().Be(BaseSha);
        commit.PullRequestNumber.Should().Be(42);
        commit.Branch.Should().Be("feature/thing");
    }

    /// <summary>
    /// The regression. A push landing after a PR event used to overwrite the PR
    /// base with the previous ref tip, silently and unrecoverably — the field
    /// stayed populated and plausible, which is what made it so hard to notice.
    /// </summary>
    [Fact]
    public async Task A_push_landing_after_a_pull_request_leaves_the_base_intact()
    {
        var store = Store;
        using var session = store.OpenSession();
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha)));
        await DeliverForgeEventsAsync(session, bus);
        bus.Messages.Clear();
        await recipient.HandleAsync(Message("push", PushJson(after: HeadSha, before: PreviousTip)));
        await DeliverForgeEventsAsync(session, bus);

        var commit = await LoadCommit(session, HeadSha);
        commit!.ParentSha.Should().Be(BaseSha, "the pull_request webhook is the only writer of this field");
        commit.ParentSha.Should().NotBe(PreviousTip);
        // The push still contributes what it alone knows.
        commit.Message.Should().Be("a commit");
    }

    [Fact]
    public async Task A_push_alone_records_no_parent_sha()
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus).HandleAsync(Message("push", PushJson(after: HeadSha, before: PreviousTip)));
        await DeliverForgeEventsAsync(session, bus);

        var commit = await LoadCommit(session, HeadSha);
        commit.Should().NotBeNull();
        commit!.Branch.Should().Be("master");
        commit.ParentSha.Should().BeNull("`before` is a ref tip, not this commit's parent");
    }

    /// <summary>
    /// GitHub re-sends `synchronize` with an updated base when the base branch
    /// advances, so the writer is `=` rather than `??=` — a frozen first-seen
    /// base would go quietly stale.
    /// </summary>
    [Fact]
    public async Task A_synchronize_updates_the_base_when_the_base_branch_moved()
    {
        const string movedBase = "dddddddddddddddddddddddddddddddddddddddd";
        var store = Store;
        using var session = store.OpenSession();
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha)));
        await DeliverForgeEventsAsync(session, bus);
        bus.Messages.Clear();
        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, movedBase, action: "synchronize")));
        await DeliverForgeEventsAsync(session, bus);

        (await LoadCommit(session, HeadSha))!.ParentSha.Should().Be(movedBase);
    }

    [Fact]
    public async Task A_branch_creation_no_longer_stores_the_all_zero_sha()
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session, out var bus).HandleAsync(
            Message("push", PushJson(after: HeadSha, before: new string('0', 40))));

        await DeliverForgeEventsAsync(session, bus);

        (await LoadCommit(session, HeadSha))!.ParentSha.Should().BeNull();
    }

    // ---------------------------------------------------------------------------------------
    // #389 — branch deletion. An irreversible action against a user's repository that shipped
    // with no test of any kind. Each fact below is one arm of DeleteHeadBranchIfEnabled; the
    // arms are what keep it safe, so proving them individually is the point.
    // ---------------------------------------------------------------------------------------

    /// <summary>Seeds the base repository with the opt-in in whatever state the test needs.</summary>
    /// <summary>The account id the shared payload's owner resolves to.</summary>
    private const long OwnerId = 1;

    /// <summary>
    /// Seeds the repository, and optionally the account it inherits from.
    /// </summary>
    /// <param name="policy">The repository's own answer, or <c>Inherit</c> to defer.</param>
    /// <param name="accountDefault">
    /// When given, an <c>Account</c> is stored with this default. Absent means no account document
    /// at all — which must resolve to "do not delete", not to a crash.
    /// </param>
    private static async Task SeedRepositoryAsync(
        ISparkSession session,
        EDeleteBranchPolicy policy,
        bool? accountDefault = null)
    {
        if (accountDefault is not null)
        {
            await session.StoreAsync(
                new Account
                {
                    GitHubId = OwnerId,
                    Login = "acme",
                    DeleteBranchOnPrClose = accountDefault.Value,
                },
                Account.DocumentId(EForgeProvider.GitHub, OwnerId));
        }

        await session.StoreAsync(
            new Repository
            {
                GitHubId = RepoId,
                Name = "widgets",
                OwnerLogin = "acme",
                Account = accountDefault is null ? null : Account.DocumentId(EForgeProvider.GitHub, OwnerId),
                DeleteBranchOnPrClose = policy,
            },
            Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        await session.SaveChangesAsync();
    }

    private static string MergedPr(bool headFromFork = false)
        => PullRequestJson(HeadSha, BaseSha, action: "closed", merged: true, headFromFork: headFromFork);

    /// <summary>
    /// merge-queue PRD §0 D94: the merged event carries GitHub's <c>merge_commit_sha</c>, so a merge the queue
    /// requested records its commit even when this event beats the queue's own poll.
    /// </summary>
    [Fact]
    public async Task A_merged_pull_request_event_carries_the_merge_commit()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Enabled);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));

        var merged = bus.Messages.OfType<ForgeWebhookMessage<PullRequestMerged>>().Should().ContainSingle().Which.Event;
        merged.MergeCommitSha.Should().Be(BaseSha, "the fixture's merge_commit_sha");
        merged.BaseRef.Should().Be("master");
    }

    /// <summary>Labels as Octokit requires them, which is every field a delivery carries.</summary>
    private static string LabelsJson(params string[] names) => "[" + string.Join(',', names.Select((name, i) => $$"""
        { "id": {{i + 1}}, "node_id": "L_{{i + 1}}", "url": "https://api.github.com/repos/acme/widgets/labels/{{i + 1}}",
          "name": "{{name}}", "color": "ededed", "default": false, "description": null }
        """)) + "]";

    private static IEnumerable<BackportRequested> Backports(RecordingMessageBus bus)
        => bus.Of<ForgeWebhookMessage<BackportRequested>>().Select(m => m.Event);

    private static string TagPushJson(string reference, bool created = true, bool deleted = false, bool bot = false)
    {
        var json = PushJson(after: HeadSha, before: new string('0', 40))
            .Replace("\"ref\": \"refs/heads/master\"", $"\"ref\": \"{reference}\"", StringComparison.Ordinal)
            .Replace("\"created\": false, \"deleted\": false", $"\"created\": {(created ? "true" : "false")}, \"deleted\": {(deleted ? "true" : "false")}", StringComparison.Ordinal);
        return bot ? json.Replace("\"type\": \"Organization\"", "\"type\": \"Bot\"", StringComparison.Ordinal) : json;
    }

    /// <summary>Segment P (M6): a version tag a person creates is raised for the hand-tag check; a deleted tag, a bot's
    /// tag and a branch push are not.</summary>
    [Fact]
    public async Task A_tag_a_person_creates_is_raised_and_a_deleted_or_bot_tag_is_not()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Inherit);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("push", TagPushJson("refs/tags/Acme.Core/v11.5.0")));
        await recipient.HandleAsync(Message("push", TagPushJson("refs/tags/Acme.Core/v11.6.0", created: false, deleted: true)));
        await recipient.HandleAsync(Message("push", TagPushJson("refs/tags/Acme.Core/v11.7.0", bot: true)));
        await recipient.HandleAsync(Message("push", PushJson(after: HeadSha, before: PreviousTip)));

        bus.Of<ForgeWebhookMessage<TagPushed>>().Select(m => m.Event).Should().Equal(
            new TagPushed(Repository.DocumentId(EForgeProvider.GitHub, RepoId).ToLowerInvariant(), "Acme.Core/v11.5.0", HeadSha, "acme"));
    }

    /// <summary>
    /// #153 D10: the backport labels a pull request carried as it merged ask for those lines, as the merger (who may be the
    /// queue's bot: the label was applied by someone, and the merge needed write access). The merge is still raised.
    /// </summary>
    [Fact]
    public async Task A_merge_carrying_backport_labels_asks_for_those_lines_as_the_merger()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Inherit);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, action: "closed", merged: true,
            labels: LabelsJson("backport 8.x", "bug", "backport: 9.x", "Backport 8.x"))));

        Backports(bus).Should().ContainSingle().Which.Should().BeEquivalentTo(new BackportRequested(
            Repository.DocumentId(EForgeProvider.GitHub, RepoId).ToLowerInvariant(), 42, ["8.x", "9.x"], "acme", EBackportSource.Merge));
        bus.Of<ForgeWebhookMessage<PullRequestMerged>>().Should().ContainSingle();
    }

    [Fact]
    public async Task A_merge_without_backport_labels_or_of_an_unknown_repository_asks_for_nothing()
    {
        var store = Store;
        using var session = store.OpenSession();
        var unknown = CreateRecipient(session, out var unknownBus);
        await unknown.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, action: "closed", merged: true,
            labels: LabelsJson("backport 8.x"))));
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Inherit);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", PullRequestJson(HeadSha, BaseSha, action: "closed", merged: true,
            labels: LabelsJson("bug", "backported"))));

        Backports(unknownBus).Should().BeEmpty();
        Backports(bus).Should().BeEmpty();
        bus.Of<ForgeWebhookMessage<PullRequestMerged>>().Should().ContainSingle();
    }

    [Fact]
    public async Task A_merged_pull_request_deletes_its_head_branch_when_the_repository_opted_in()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Enabled);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));
        var forge = await DeliverForgeEventsAsync(session, bus);

        // Asserted on the forge rather than on an installation client: deleting a ref is the one
        // part of this that is forge work, and it moved behind IForgeIntegration in M8c.
        forge.DeletedBranches.Should().Equal("feature/thing");
    }

    [Fact]
    public async Task A_closed_but_unmerged_pull_request_keeps_its_branch()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Enabled);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request",
            PullRequestJson(HeadSha, BaseSha, action: "closed", merged: false)));

        var forge = await DeliverForgeEventsAsync(session, bus);
        forge.DeletedBranches.Should().BeEmpty("abandoning a pull request must not destroy the work on it");
    }

    [Fact]
    public async Task The_opt_in_is_respected()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Disabled);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));

        (await DeliverForgeEventsAsync(session, bus)).DeletedBranches.Should().BeEmpty();
    }

    [Fact]
    public async Task An_unknown_repository_deletes_nothing()
    {
        // No Repository document at all — the load returns null and the method must return, not throw.
        var store = Store;
        using var session = store.OpenSession();
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));

        (await DeliverForgeEventsAsync(session, bus)).DeletedBranches.Should().BeEmpty();
    }

    [Fact]
    public async Task A_head_branch_in_a_fork_is_never_deleted()
    {
        // The opt-in is on the base repository and cannot speak for someone else's fork.
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Enabled);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr(headFromFork: true)));

        (await DeliverForgeEventsAsync(session, bus)).DeletedBranches.Should().BeEmpty();
    }

    /// <summary>Runs the neutral half on one merged pull request, in a repository that deletes merged branches.</summary>
    private async Task<CodeCoverage.Tests.Services.ScriptedDiffService> DeliverMergeAsync(
        CodeCoverage.Tests.Services.ScriptedDiffService forge, string headRef = "feature/thing", string? baseRef = "master", string? defaultBranch = "master")
    {
        using var session = Store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Enabled);
        var id = Repository.DocumentId(EForgeProvider.GitHub, RepoId);
        (await session.LoadAsync<Repository>(id))!.DefaultBranch = defaultBranch;
        await session.SaveChangesAsync();

        var bus = new RecordingMessageBus();
        bus.Messages.Add(new ForgeWebhookMessage<PullRequestMerged>(EForgeProvider.GitHub,
            new PullRequestMerged(id, 42, headRef, HeadIsFromSameRepository: true, MergeCommitSha: null, BaseRef: baseRef)));
        return await DeliverForgeEventsAsync(session, bus, forge);
    }

    /// <summary>
    /// #742: deleting the branch of #725 through the API closed #732, which was based on it. What is based on the branch moves to
    /// the merged pull request's base first, and is told so.
    /// </summary>
    [Fact]
    public async Task Issue742_what_is_based_on_a_merged_branch_moves_to_its_base_before_the_branch_goes()
    {
        var forge = await DeliverMergeAsync(new());

        var (from, to, comment, deletedBefore) = forge.Retargets.Should().ContainSingle().Which;
        from.Should().Be("feature/thing");
        to.Should().Be("master");
        deletedBefore.Should().Be(0, "GitHub closes them when the branch goes first");
        comment.Should().Contain("now `master`").And.Contain("the branch of #42").And.Contain("git rebase --onto");
        forge.DeletedBranches.Should().Equal("feature/thing");
    }

    [Fact]
    public async Task Issue742_a_branch_that_something_is_still_based_on_stays()
        => (await DeliverMergeAsync(new() { RetargetSucceeds = false })).DeletedBranches.Should().BeEmpty();

    /// <summary>Merging master into a release branch must not move every pull request that is based on master.</summary>
    [Fact]
    public async Task Issue742_the_default_branch_stays_with_everything_based_on_it()
    {
        var forge = await DeliverMergeAsync(new(), headRef: "master", baseRef: "release/1.x");

        forge.Retargets.Should().BeEmpty();
        forge.DeletedBranches.Should().BeEmpty();
    }

    [Fact]
    public async Task Issue742_a_protected_branch_stays_with_everything_based_on_it()
    {
        var forge = await DeliverMergeAsync(new() { ProtectedBranches = { "release/1.x" } }, headRef: "release/1.x");

        forge.Retargets.Should().BeEmpty();
        forge.DeletedBranches.Should().BeEmpty();
    }

    /// <summary>The App's own ruleset protects these against everybody else, so that says nothing here.</summary>
    [Fact]
    public async Task Issue742_the_apps_own_backport_branch_goes_although_it_is_protected()
    {
        const string branch = "backport/7-dotnet-10.x";
        var forge = await DeliverMergeAsync(new() { ProtectedBranches = { branch } }, headRef: branch, baseRef: "release/dotnet-10.x");

        forge.DeletedBranches.Should().Equal(branch);
    }

    [Fact]
    public async Task Issue742_without_the_merged_base_the_branch_stays()
    {
        var forge = await DeliverMergeAsync(new(), baseRef: null);

        forge.Retargets.Should().BeEmpty();
        forge.DeletedBranches.Should().BeEmpty();
    }

    /// <summary>
    /// ⚠️ <b>The payload's installation node is no longer the gate — this is a behaviour change.</b>
    /// </summary>
    /// <remarks>
    /// The old test here asserted that a <c>pull_request</c> payload carrying no <c>installation</c>
    /// deleted nothing, because the recipient read the installation straight off the delivery. M8c
    /// moved the delete behind <see cref="CodeCoverage.Forge.IForgeIntegration.DeleteBranchAsync"/>,
    /// which resolves the installation from the <em>repository's own account</em> — the same source
    /// every other GitHub call in this app already used.
    /// <para>
    /// So the behaviour genuinely changed: a delivery with no installation node now still deletes,
    /// provided the repository's account has one. That is the better of the two, and deliberate —
    /// the payload field describes the delivery, while the account's installation is the credential
    /// we would actually authenticate with. Reading one and authenticating with the other was the
    /// inconsistency.
    /// </para>
    /// <para>
    /// The protection did not disappear, it moved: no installation on the account means no
    /// credential, and <c>GitHubForgeClient</c> declines quietly rather than calling the API. That
    /// is covered by <c>GitHubForgeClientBranchDeleteTests.No_installation_declines_quietly</c>.
    /// </para>
    /// </remarks>

    private static Octokit.IResponse ResponseWith(System.Net.HttpStatusCode status)
    {
        var response = Substitute.For<Octokit.IResponse>();
        response.StatusCode.Returns(status);
        response.Body.Returns("{}");
        response.Headers.Returns(new Dictionary<string, string>());
        return response;
    }

    // -------------------------------------------------------------------------------------
    // Inheritance. The per-repository flag was unusable at scale — an owner with 180
    // repositories would have ticked 180 boxes — so a repository that says nothing now defers
    // to its account.
    // -------------------------------------------------------------------------------------

    [Fact]
    public async Task An_inheriting_repository_follows_its_account()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Inherit, accountDefault: true);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));
        var forge = await DeliverForgeEventsAsync(session, bus);

        // Asserted on the forge rather than on an installation client: deleting a ref is the one
        // part of this that is forge work, and it moved behind IForgeIntegration in M8c.
        forge.DeletedBranches.Should().Equal("feature/thing");
    }

    [Fact]
    public async Task An_inheriting_repository_does_nothing_when_its_account_is_off()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Inherit, accountDefault: false);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));

        (await DeliverForgeEventsAsync(session, bus)).DeletedBranches.Should().BeEmpty();
    }

    /// <summary>
    /// The override that matters most: an account may enable deletion broadly while one repository
    /// opts out. Without <c>Disabled</c> as a distinct state from <c>Inherit</c>, that is
    /// inexpressible — which is the whole reason this is an enum rather than a nullable bool.
    /// </summary>
    [Fact]
    public async Task A_repository_can_opt_out_of_an_account_that_is_on()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Disabled, accountDefault: true);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));

        (await DeliverForgeEventsAsync(session, bus)).DeletedBranches.Should().BeEmpty();
    }

    [Fact]
    public async Task A_repository_can_opt_in_while_its_account_is_off()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Enabled, accountDefault: false);
        var recipient = CreateRecipient(session, out var bus);

        await recipient.HandleAsync(Message("pull_request", MergedPr()));
        var forge = await DeliverForgeEventsAsync(session, bus);

        // Asserted on the forge rather than on an installation client: deleting a ref is the one
        // part of this that is forge work, and it moved behind IForgeIntegration in M8c.
        forge.DeletedBranches.Should().Equal("feature/thing");
    }

    /// <summary>
    /// No account document at all — a repository whose owner was never stored. Must resolve to "do
    /// not delete" rather than throwing on the webhook path, where an exception costs the event.
    /// </summary>
    [Fact]
    public async Task An_inheriting_repository_with_no_account_deletes_nothing()
    {
        var store = Store;
        using var session = store.OpenSession();
        await SeedRepositoryAsync(session, EDeleteBranchPolicy.Inherit);
        var recipient = CreateRecipient(session, out var bus);

        var act = async () => await recipient.HandleAsync(Message("pull_request", MergedPr()));

        await act.Should().NotThrowAsync();
        (await DeliverForgeEventsAsync(session, bus)).DeletedBranches.Should().BeEmpty();
    }

    /// <summary>
    /// The resolver in isolation, so the precedence rule is pinned independently of the webhook
    /// plumbing that consumes it.
    /// </summary>
    [Theory]
    [InlineData(EDeleteBranchPolicy.Enabled, false, true)]
    [InlineData(EDeleteBranchPolicy.Enabled, true, true)]
    [InlineData(EDeleteBranchPolicy.Disabled, true, false)]
    [InlineData(EDeleteBranchPolicy.Disabled, false, false)]
    [InlineData(EDeleteBranchPolicy.Inherit, true, true)]
    [InlineData(EDeleteBranchPolicy.Inherit, false, false)]
    public void The_resolver_prefers_the_repository_then_the_account(
        EDeleteBranchPolicy policy, bool accountDefault, bool expected)
    {
        var repository = new Repository { DeleteBranchOnPrClose = policy };
        var account = new Account { DeleteBranchOnPrClose = accountDefault };

        Repository.ResolveDeleteBranchOnPrClose(repository, account).Should().Be(expected);
    }

    [Fact]
    public void The_resolver_is_safe_when_either_document_is_missing()
    {
        Repository.ResolveDeleteBranchOnPrClose(null, null).Should().BeFalse();
        Repository.ResolveDeleteBranchOnPrClose(new Repository(), null).Should().BeFalse();
        // An explicit Enabled still wins with no account to consult.
        Repository.ResolveDeleteBranchOnPrClose(
            new Repository { DeleteBranchOnPrClose = EDeleteBranchPolicy.Enabled }, null).Should().BeTrue();
    }

    public static TheoryData<string, Exception> DeleteFailures() => new()
    {
        // Lost a race with GitHub's own delete_branch_on_merge, or deleted by hand.
        { "404 already gone", new Octokit.NotFoundException(ResponseWith(System.Net.HttpStatusCode.NotFound)) },
        // Normally a protected branch. Retrying would fail identically every time.
        { "422 protected", new Octokit.ApiValidationException() },
        // A raised permission the installation has not accepted — Octokit's typed shape.
        { "403 forbidden", new Octokit.ForbiddenException(ResponseWith(System.Net.HttpStatusCode.Forbidden)) },
        // ...and its untyped shape. Octokit raises a bare ApiException for some 403s, which is why
        // PullRequestCommentPublisher catches on StatusCode rather than on the exception type.
        { "403 as a bare ApiException", new Octokit.ApiException(ResponseWith(System.Net.HttpStatusCode.Forbidden)) },
        { "anything else", new InvalidOperationException("boom") },
    };

    // ------------------------------------------------------------------------------------------
    // Manifest scan trigger (dependency-updates PRD §6.3)
    // ------------------------------------------------------------------------------------------

    /// <summary>A push payload commit, in GitHub's shape, touching the given paths.</summary>
    private static string PushCommitJson(int index, string[]? added = null, string[]? modified = null, string[]? removed = null)
    {
        static string List(string[]? paths) => "[" + string.Join(",", (paths ?? []).Select(p => $"\"{p}\"")) + "]";
        return $$"""
            {
              "id": "{{index:x40}}", "tree_id": "t{{index}}", "distinct": true,
              "message": "commit {{index}}", "timestamp": "2026-08-18T09:00:00Z",
              "url": "https://github.com/acme/widgets/commit/{{index:x40}}",
              "author": { "name": "Ada", "email": "ada@example.com" },
              "committer": { "name": "Ada", "email": "ada@example.com" },
              "added": {{List(added)}}, "removed": {{List(removed)}}, "modified": {{List(modified)}}
            }
            """;
    }

    private static string PushWithCommits(string branch, params string[] commits)
        => PushJson(after: HeadSha, before: PreviousTip)
            .Replace("\"ref\": \"refs/heads/master\"", $"\"ref\": \"refs/heads/{branch}\"")
            .Replace("\"commits\": []", "\"commits\": [" + string.Join(",", commits) + "]");

    [Fact]
    public async Task A_default_branch_push_that_changes_a_manifest_queues_one_scan_keyed_on_the_head()
    {
        var store = Store;
        using var session = store.OpenSession();
        var json = PushWithCommits("master",
            PushCommitJson(1, modified: ["src/app.ts"]),
            PushCommitJson(2, modified: ["libs/widget/package.json"]));

        await CreateRecipient(session, out var bus).HandleAsync(Message("push", json));

        var scan = bus.Of<CodeCoverage.Dependencies.ScanRepositoryManifestsMessage>().Should().ContainSingle().Which;
        scan.RepositoryId.Should().Be(Repository.DocumentId(EForgeProvider.GitHub, RepoId).ToLowerInvariant(), "the loaded repository's id (#536 D7)");
        bus.DeduplicationKeys.Should().Contain($"manifest-scan-{scan.RepositoryId}-{HeadSha}");
    }

    /// <summary>A deleted manifest changes what the repository consumes just as much as an edited one.</summary>
    [Theory]
    [InlineData("added", "src/Widget/Widget.csproj")]
    [InlineData("removed", ".github/workflows/ci.yml")]
    [InlineData("modified", "docker/Dockerfile")]
    public async Task Added_removed_and_modified_manifests_all_trigger(string list, string path)
    {
        var store = Store;
        using var session = store.OpenSession();
        var commit = list switch
        {
            "added" => PushCommitJson(1, added: [path]),
            "removed" => PushCommitJson(1, removed: [path]),
            _ => PushCommitJson(1, modified: [path]),
        };

        await CreateRecipient(session, out var bus).HandleAsync(Message("push", PushWithCommits("master", commit)));

        bus.Of<CodeCoverage.Dependencies.ScanRepositoryManifestsMessage>().Should().ContainSingle();
    }

    [Fact]
    public async Task A_push_that_changes_no_manifest_queues_no_scan()
    {
        var store = Store;
        using var session = store.OpenSession();
        var json = PushWithCommits("master",
            PushCommitJson(1, modified: ["src/app.ts"]),
            // Under a skipped directory, so not a manifest of this repository.
            PushCommitJson(2, added: ["node_modules/left-pad/package.json"]));

        await CreateRecipient(session, out var bus).HandleAsync(Message("push", json));

        bus.Of<CodeCoverage.Dependencies.ScanRepositoryManifestsMessage>().Should().BeEmpty();
    }

    [Fact]
    public async Task A_manifest_change_on_another_branch_queues_no_scan()
    {
        var store = Store;
        using var session = store.OpenSession();
        var json = PushWithCommits("feature", PushCommitJson(1, modified: ["package.json"]));

        await CreateRecipient(session, out var bus).HandleAsync(Message("push", json));

        bus.Of<CodeCoverage.Dependencies.ScanRepositoryManifestsMessage>().Should().BeEmpty();
    }

    /// <summary>
    /// GitHub lists at most 20 commits in a push payload, so a push of 20 may have dropped the one
    /// that changed a manifest: it scans even though no listed commit touched one.
    /// </summary>
    [Fact]
    public async Task A_push_whose_commit_list_may_be_truncated_always_scans()
    {
        var store = Store;
        using var session = store.OpenSession();
        var commits = Enumerable.Range(1, 20).Select(i => PushCommitJson(i, modified: [$"src/file{i}.ts"])).ToArray();

        await CreateRecipient(session, out var bus).HandleAsync(Message("push", PushWithCommits("master", commits)));

        bus.Of<CodeCoverage.Dependencies.ScanRepositoryManifestsMessage>().Should().ContainSingle();
    }
}

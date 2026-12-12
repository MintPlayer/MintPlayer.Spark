using CodeCoverage.Entities;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using CodeCoverage.MergeQueue;
using CodeCoverage.PackageVersioning;
using CodeCoverage.Tests.CommitGraph;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using NSubstitute;
using Xunit;

namespace CodeCoverage.Tests.PackageVersioning;

/// <summary>
/// <c>versioning.lines.trigger: each-commit</c> (docs/automatic_releases_PRD.md): what one check promotes, what it says and
/// where, what it tries again, and how it follows the release runs. The git writer is a fake.
/// </summary>
public class AutomaticReleaseTests : CoverageTest
{
    private const string RepositoryId = "repositories/github/626";
    private const string Dotnet = "release/dotnet-11.x";
    private const string Angular = "release/angular-22.x";
    private const string Workflow = "release.yml";

    private static readonly string Old = new('a', 40);
    private static readonly string Green = new('c', 40);
    private static readonly string Newer = new('d', 40);
    private static readonly string Promotion = new('1', 40);

    private const string EachCommit = "versioning:\n  lines:\n    current: promote\n    trigger: each-commit\n    workflow: release.yml\n";

    private readonly FakeForgeVersioning forge = new();
    private readonly IForgeMergeQueue git = Substitute.For<IForgeMergeQueue>();
    private readonly IForgeIntegration integration = Substitute.For<IForgeIntegration>();
    private readonly IGitWriterSidecar writer = Substitute.For<IGitWriterSidecar>();
    private readonly MutableTime time = new(new DateTimeOffset(2026, 12, 12, 12, 0, 0, TimeSpan.Zero));
    private readonly List<GitWriterPromoteRequest> asked = [];
    private Func<GitWriterPromoteResult> answer = () => Result(Line(Dotnet, GitWriterPromoteLineResult.Promoted), Line(Angular, GitWriterPromoteLineResult.Unchanged));

    public AutomaticReleaseTests()
    {
        git.Provider.Returns(EForgeProvider.GitHub);
        integration.Provider.Returns(EForgeProvider.GitHub);
        writer.IsConfigured.Returns(true);
        Yml(EachCommit);
        Runs("main", Run(9, Green));
        Runs(Dotnet);
        Runs(Angular);
        git.ListBranchesAsync(Arg.Any<Repository>(), Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns([Dotnet, Angular, "release/dotnet-10.x"]);
        git.GetWriterAccessAsync(Arg.Any<Repository>(), null, true, Arg.Any<CancellationToken>())
            .Returns(new ForgePushAccess(new ForgeWriterAccess("https://example.invalid/acme/widgets.git", "https://example.invalid/acme/widgets.git", "x", "y"), null));
        writer.VersioningPromoteAsync(Arg.Do<GitWriterPromoteRequest>(asked.Add), Arg.Any<CancellationToken>()).Returns(_ => answer());
        forge.MergedPullRequests[Green] = [7];
        forge.MergedPullRequests[Newer] = [8];
    }

    private static ForgeWorkflowRun Run(long id, string sha, string? conclusion = "success", bool foreign = false)
        => new(id, conclusion is null ? "in_progress" : "completed", conclusion, sha, "main", $"https://example.invalid/runs/{id}", Foreign: foreign);

    private static GitWriterPromoteLineResult Line(string branch, string outcome, string? commit = null, string? detail = null, string[]? paths = null)
        => new(branch, outcome, commit ?? Promotion, paths ?? [], [], Detail: detail);

    private static GitWriterPromoteResult Result(params GitWriterPromoteLineResult[] lines) => new(GitWriterPromoteResult.Promoted, null, lines, null, 10, []);

    private void Yml(string yml)
        => integration.GetFileContentAsync(Arg.Any<Repository>(), "main", CoverageYml.FileName, Arg.Any<CancellationToken>()).Returns(yml);

    private void Runs(string branch, params ForgeWorkflowRun[] runs)
        => git.ListWorkflowRunsAsync(Arg.Any<Repository>(), Workflow, branch, Arg.Any<CancellationToken>()).Returns(runs);

    /// <summary>The repository, and what the app already handled: by default an older commit, so <see cref="Green"/> is new.</summary>
    private async Task SeedAsync(Action<AutomaticRelease>? change = null, bool state = true, params object[] more)
    {
        using var seed = Store.OpenSession();
        await seed.StoreAsync(new Repository { FullName = "acme/widgets", Provider = EForgeProvider.GitHub, DefaultBranch = "main", GitHubId = 626 }, RepositoryId);
        if (state)
        {
            var followed = new AutomaticRelease { Repository = RepositoryId, Workflow = Workflow, HandledCommit = Old };
            change?.Invoke(followed);
            await seed.StoreAsync(followed, AutomaticRelease.DocumentId(RepositoryId));
        }
        foreach (var version in more.OfType<ReleaseVersion>()) await seed.StoreAsync(version, version.Id.Value);
        await seed.SaveChangesAsync();
    }

    private async Task CheckAsync(string? pushed = null)
    {
        using var session = Store.OpenSession();
        var promotions = new LinePromotions(session, writer, time, NullLogger<LinePromotions>.Instance);
        await new AutomaticReleaseRecipient(session, new SingleForgeResolver(integration), [forge], [git], promotions, time, NullLogger<AutomaticReleaseRecipient>.Instance)
            .HandleAsync(new AutomaticReleaseMessage { RepositoryId = RepositoryId, PushedCommit = pushed });
    }

    private async Task<AutomaticRelease?> StateAsync()
    {
        using var session = Store.OpenSession();
        return await session.LoadAsync<AutomaticRelease>(AutomaticRelease.DocumentId(RepositoryId));
    }

    private static AutomaticReleasePromotion Awaited(string branch, string commit, string source, DateTimeOffset at)
        => new() { Branch = branch, Commit = commit, Source = source, AtUtc = at.UtcDateTime };

    // ── What is promoted ─────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_green_commit_promotes_the_current_lines_like_a_bare_release_and_tells_its_pull_request()
    {
        await SeedAsync();

        await CheckAsync();

        var request = asked.Should().ContainSingle().Which;
        request.Commit.Should().Be(Green);
        // Not dotnet-10.x: a past line takes backports. And only when changed, so a line nothing changed for stays.
        request.Lines.Should().BeEquivalentTo([new GitWriterPromoteLine(Dotnet, "dotnet", 11, true), new GitWriterPromoteLine(Angular, "angular", 22, true)]);
        var comment = forge.Comments.Should().ContainSingle().Which;
        comment.Number.Should().Be(7);
        comment.Body.Should().Contain($"`{Dotnet}`: promoted").And.NotContain(Angular);
        var state = await StateAsync();
        state!.HandledCommit.Should().Be(Green);
        state.Promotions.Should().ContainSingle().Which.Should().BeEquivalentTo(Awaited(Dotnet, Promotion, Green, time.Now));
        state.Reports.Should().BeEmpty();
        await git.Received(1).RevokeWriterAccessAsync(Arg.Any<Repository>(), Arg.Any<ForgeWriterAccess>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task The_same_commit_is_handled_once()
    {
        await SeedAsync();

        await CheckAsync();
        await CheckAsync();

        asked.Should().ContainSingle();
        forge.Comments.Should().ContainSingle();
    }

    [Theory]
    [InlineData(GitWriterPromoteLineResult.Unchanged)]
    [InlineData(GitWriterPromoteLineResult.Contained)]
    public async Task A_commit_that_changes_no_line_is_handled_without_a_word(string outcome)
    {
        await SeedAsync();
        answer = () => Result(Line(Dotnet, outcome), Line(Angular, outcome));

        await CheckAsync();

        forge.Comments.Should().BeEmpty();
        forge.CommitComments.Should().BeEmpty();
        (await StateAsync())!.HandledCommit.Should().Be(Green);
    }

    /// <summary>D6: GitHub lists a fork's pull request from its own <c>main</c> among the runs of <c>main</c>.</summary>
    [Fact]
    public async Task A_run_that_is_not_the_repositorys_own_and_one_that_did_not_pass_are_passed_over()
    {
        await SeedAsync();
        Runs("main", Run(12, new string('f', 40), null), Run(11, new string('e', 40), foreign: true), Run(10, Newer, "failure"), Run(9, Green));

        await CheckAsync();

        asked.Should().ContainSingle().Which.Commit.Should().Be(Green);
    }

    [Fact]
    public async Task Without_a_green_run_nothing_is_asked()
    {
        await SeedAsync();
        Runs("main", Run(10, Newer, "failure"));

        await CheckAsync();

        asked.Should().BeEmpty();
        (await StateAsync())!.HandledCommit.Should().Be(Old);
    }

    /// <summary>D12: a tag pushed by hand waits in a record, which says who pushed it.</summary>
    [Fact]
    public async Task A_version_recorded_from_a_tag_is_placed_and_keeps_its_pusher()
    {
        const string Tag = "Acme.Core/v11.4.0";
        var id = ReleaseVersion.DocumentId(RepositoryId, Tag);
        await SeedAsync(more: new ReleaseVersion
        {
            Id = Id<ReleaseVersion>.FromTrusted(id), Repository = RepositoryId, PackageId = "Acme.Core", Version = "11.4.0", Tag = Tag,
            Actor = "octo", Source = ReleaseVersion.FromTag, RecordedUtc = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc),
        });
        answer = () => Result(new GitWriterPromoteLineResult(Dotnet, GitWriterPromoteLineResult.Promoted, Promotion, [], [], Tags: [Tag]));

        await CheckAsync();

        asked.Single().Versions.Should().BeEquivalentTo([new GitWriterPromoteVersion("Acme.Core", "11.4.0", true)]);
        using var session = Store.OpenSession();
        var record = await session.LoadAsync<ReleaseVersion>(id);
        (record!.PlacedCommit, record.Actor, record.Source).Should().Be((Promotion, "octo", ReleaseVersion.FromTag));
    }

    // ── The setting ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Turning_it_on_releases_nothing_until_the_next_green_commit()
    {
        await SeedAsync(state: false);

        await CheckAsync(pushed: Newer);

        asked.Should().BeEmpty("what is green already was there before the setting");
        var state = await StateAsync();
        (state!.Repository, state.Workflow, state.HandledCommit).Should().Be((RepositoryId, Workflow, Green));

        Runs("main", Run(10, Newer), Run(9, Green));
        await CheckAsync();
        asked.Should().ContainSingle().Which.Commit.Should().Be(Newer);
        forge.Comments.Should().ContainSingle().Which.Number.Should().Be(8);
    }

    [Fact]
    public async Task The_commit_that_turns_it_on_releases_when_it_is_green_before_the_first_check()
    {
        await SeedAsync(state: false);

        await CheckAsync(pushed: Green);

        asked.Should().ContainSingle().Which.Commit.Should().Be(Green);
    }

    [Theory]
    [InlineData("versioning:\n  lines:\n    current: promote\n    trigger: manual\n    workflow: release.yml\n")]
    [InlineData("versioning:\n  lines: {}\n")]
    [InlineData("coverage:\n")]
    public async Task Without_the_setting_the_app_forgets_the_repository_and_promotes_nothing(string yml)
    {
        await SeedAsync();
        Yml(yml);

        await CheckAsync();

        asked.Should().BeEmpty();
        (await StateAsync()).Should().BeNull();
    }

    [Fact]
    public async Task An_invalid_section_releases_nothing_and_keeps_what_is_known()
    {
        await SeedAsync();
        Yml("versioning:\n  lines:\n    current: promote\n    trigger: nightly\n    workflow: release.yml\n");

        await CheckAsync();

        asked.Should().BeEmpty();
        (await StateAsync())!.HandledCommit.Should().Be(Old);
    }

    [Fact]
    public async Task A_repository_that_is_gone_is_forgotten()
    {
        using (var seed = Store.OpenSession())
        {
            await seed.StoreAsync(new AutomaticRelease { Repository = RepositoryId, Workflow = Workflow }, AutomaticRelease.DocumentId(RepositoryId));
            await seed.SaveChangesAsync();
        }

        await CheckAsync();

        (await StateAsync()).Should().BeNull("the hourly job would ask about it forever");
    }

    // ── What goes wrong ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_writer_that_is_down_is_told_once_and_tried_again()
    {
        await SeedAsync();
        answer = () => throw new HttpRequestException("Connection refused");

        await CheckAsync();
        await CheckAsync();

        asked.Should().HaveCount(2);
        forge.Comments.Should().ContainSingle().Which.Body.Should().Contain("the git writer was unavailable").And.Contain("tried again every hour");
        (await StateAsync())!.HandledCommit.Should().Be(Old);

        answer = () => Result(Line(Dotnet, GitWriterPromoteLineResult.Promoted));
        await CheckAsync();
        forge.Comments.Should().HaveCount(2);
        forge.Comments[1].Body.Should().Contain("promoted");
    }

    [Fact]
    public async Task A_forge_that_refuses_is_told_once_and_tried_again()
    {
        await SeedAsync();
        git.GetWriterAccessAsync(Arg.Any<Repository>(), null, true, Arg.Any<CancellationToken>())
            .Returns<ForgePushAccess>(_ => throw new ForgeAccessDeniedException("Resource not accessible by integration", "contents=write"));

        await CheckAsync();
        await CheckAsync();

        forge.Comments.Should().ContainSingle().Which.Body.Should().Contain("missing the contents=write permission");
        (await StateAsync())!.HandledCommit.Should().Be(Old);
    }

    [Fact]
    public async Task A_commit_the_writer_cannot_plan_is_told_and_not_tried_again()
    {
        await SeedAsync();
        answer = () => new GitWriterPromoteResult("failed", GitWriterPromoteResult.Unplannable, null, "Core.csproj is not valid XML.", 10);

        await CheckAsync();
        await CheckAsync();

        asked.Should().ContainSingle();
        forge.Comments.Should().ContainSingle().Which.Body.Should().Contain("Core.csproj is not valid XML").And.NotContain("tried again");
        (await StateAsync())!.HandledCommit.Should().Be(Green);
    }

    [Fact]
    public async Task A_line_with_changes_of_its_own_is_refused_once()
    {
        await SeedAsync();
        answer = () => Result(Line(Dotnet, GitWriterPromoteLineResult.LineOnly, paths: ["src/Hotfix.cs"]), Line(Angular, GitWriterPromoteLineResult.Unchanged));

        await CheckAsync();
        await CheckAsync();

        asked.Should().ContainSingle();
        forge.Comments.Should().ContainSingle().Which.Body.Should().Contain("**not promoted**").And.Contain("`src/Hotfix.cs`");
    }

    [Fact]
    public async Task A_line_that_moved_meanwhile_is_looked_at_again()
    {
        await SeedAsync();
        answer = () => Result(Line(Dotnet, GitWriterPromoteLineResult.Moved));

        await CheckAsync();

        forge.Comments.Should().BeEmpty();
        (await StateAsync())!.HandledCommit.Should().Be(Old);
    }

    /// <summary>D8: a commit nobody made a pull request for hears only about trouble.</summary>
    [Theory]
    [InlineData(GitWriterPromoteLineResult.Promoted, 0)]
    [InlineData(GitWriterPromoteLineResult.Rejected, 1)]
    public async Task A_commit_without_a_pull_request_gets_a_comment_only_for_a_refusal(string outcome, int comments)
    {
        forge.MergedPullRequests.Clear();
        await SeedAsync();
        answer = () => Result(Line(Dotnet, outcome, detail: "a ruleset said no"));

        await CheckAsync();

        forge.Comments.Should().BeEmpty();
        forge.CommitComments.Should().HaveCount(comments);
        forge.CommitComments.Should().AllSatisfy(c => c.Sha.Should().Be(Green));
    }

    // ── The release runs (D9) ────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_release_run_that_failed_is_told_once_on_the_pull_request_it_released()
    {
        await SeedAsync(s =>
        {
            s.HandledCommit = Green;
            s.Promotions = [Awaited(Dotnet, Promotion, Green, time.Now.AddMinutes(-20))];
        });
        Runs(Dotnet, Run(21, Promotion, "failure"));

        await CheckAsync();
        await CheckAsync();

        var comment = forge.Comments.Should().ContainSingle().Which;
        comment.Number.Should().Be(7);
        comment.Body.Should().Contain($"release run of `{Dotnet}`").And.Contain("failed").And.Contain("https://example.invalid/runs/21");
        (await StateAsync())!.Promotions.Should().BeEmpty();
    }

    [Fact]
    public async Task A_release_run_that_passed_is_let_go_and_one_that_runs_is_waited_for()
    {
        await SeedAsync(s =>
        {
            s.HandledCommit = Green;
            s.Promotions = [Awaited(Dotnet, Promotion, Green, time.Now.AddMinutes(-20)), Awaited(Angular, new string('2', 40), Green, time.Now.AddMinutes(-20))];
        });
        Runs(Dotnet, Run(21, Promotion));
        Runs(Angular, Run(22, new string('2', 40), null));

        await CheckAsync();

        forge.Comments.Should().BeEmpty();
        (await StateAsync())!.Promotions.Should().ContainSingle().Which.Branch.Should().Be(Angular);
    }

    [Theory]
    [InlineData(true, 0)]
    [InlineData(false, 1)]
    public async Task A_cancelled_release_run_is_told_only_when_no_newer_one_took_its_place(bool replaced, int comments)
    {
        await SeedAsync(s =>
        {
            s.HandledCommit = Green;
            s.Promotions = [Awaited(Dotnet, Promotion, Green, time.Now.AddMinutes(-20))];
            if (replaced) s.Promotions.Add(Awaited(Dotnet, new string('2', 40), Newer, time.Now.AddMinutes(-5)));
        });
        Runs(Dotnet, Run(22, new string('2', 40), null), Run(21, Promotion, "cancelled"));

        await CheckAsync();

        forge.Comments.Should().HaveCount(comments);
        forge.Comments.Should().AllSatisfy(c => c.Body.Should().Contain("was cancelled"));
        (await StateAsync())!.Promotions.Should().HaveCount(replaced ? 1 : 0);
    }

    [Fact]
    public async Task A_promotion_whose_run_never_shows_up_is_let_go_after_a_day()
    {
        await SeedAsync(s =>
        {
            s.HandledCommit = Green;
            s.Promotions = [Awaited(Dotnet, Promotion, Green, time.Now)];
        });

        await CheckAsync();
        (await StateAsync())!.Promotions.Should().ContainSingle();

        time.Now += AutomaticReleaseRecipient.RunPatience + TimeSpan.FromMinutes(1);
        await CheckAsync();
        (await StateAsync())!.Promotions.Should().BeEmpty();
        forge.Comments.Should().BeEmpty();
    }

    // ── What wakes the check ─────────────────────────────────────────────────────────────────────

    private async Task<RecordingMessageBus> PushAsync(string branch)
    {
        using var session = Store.OpenSession();
        var bus = new RecordingMessageBus();
        await new AutomaticReleaseEventsRecipient(session, bus, writer).HandleAsync(new ForgeWebhookMessage<BranchCommitPushed>(EForgeProvider.GitHub,
            new BranchCommitPushed(RepositoryId: RepositoryId, Branch: branch, Sha: Green, Message: "feat: x", AuthoredAt: null, Created: false, PushedByBot: false, PusherLogin: "octo")));
        return bus;
    }

    [Fact]
    public async Task A_push_to_the_default_branch_wakes_it_and_another_branch_does_not()
    {
        await SeedAsync(state: false);

        (await PushAsync("main")).Of<AutomaticReleaseMessage>().Should().ContainSingle()
            .Which.Should().Be(new AutomaticReleaseMessage { RepositoryId = RepositoryId, PushedCommit = Green });
        (await PushAsync("feature/x")).Messages.Should().BeEmpty();

        writer.IsConfigured.Returns(false);
        (await PushAsync("main")).Messages.Should().BeEmpty("without a git writer nothing can be promoted");
    }

    [Fact]
    public async Task A_finished_run_wakes_it_once_per_attempt()
    {
        using var session = Store.OpenSession();
        var bus = new RecordingMessageBus { Deduplicates = true };
        var recipient = new AutomaticReleaseEventsRecipient(session, bus, writer);

        foreach (var attempt in new[] { 1, 1, 2 })
            await recipient.HandleAsync(new ForgeWebhookMessage<ReleaseWorkflowRunCompleted>(EForgeProvider.GitHub, new ReleaseWorkflowRunCompleted(RepositoryId, 9, attempt)));

        bus.Of<AutomaticReleaseMessage>().Should().HaveCount(2).And.AllSatisfy(m => m.RepositoryId.Should().Be(RepositoryId));
    }

    [Fact]
    public async Task The_hourly_job_checks_every_repository_that_releases_by_itself()
    {
        await SeedAsync();
        using var session = Store.OpenSession();
        var bus = new RecordingMessageBus();

        await new AutomaticReleasesCronJob(session, bus).RunAsync(CancellationToken.None);

        bus.Messages.Should().ContainSingle().Which.Should().Be(new AutomaticReleaseMessage { RepositoryId = RepositoryId });
    }
}

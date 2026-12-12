using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using System.Text;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Ingestion;
using CodeCoverage.Indexes;
using CodeCoverage.Ingestion.Parsing;
using CodeCoverage.Services;
using CodeCoverage.Tests.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace CodeCoverage.Tests.Ingestion;

/// <summary>
/// What fork-contributed coverage may and may not move.
/// </summary>
/// <remarks>
/// <para>
/// The design claims that a fork upload cannot affect anything outside its own pull request. The
/// claim rests on <c>Commit.ContributedFromFork</c> being honoured in two specific places —
/// <c>CommitAssembler.Promote</c> and <c>BaseResolver</c>'s usability chokepoint — and not on the
/// <c>pr/{n}/</c> document-id shape, which no query parses. These tests exercise the two places.
/// </para>
/// <para>
/// ⚠️ Each guard is paired with its negative: the same scenario with the flag cleared must promote
/// or resolve. Without that pair a guard that refused everything unconditionally would pass, and
/// "no coverage ever appears" is a failure mode this feature could plausibly ship with.
/// </para>
/// </remarks>
public class ForkContributionTests : CoverageTest
{

    private const long RepoId = 77;
    private static readonly string RepositoryId = Repository.DocumentId(EForgeProvider.GitHub, RepoId);

    private const string Lcov = "SF:/w/src/a.cs\nDA:1,1\nDA:2,1\nend_of_record\n";
    private static readonly string FileList = $"{new string('a', 40)} src/a.cs";

    private async Task SeedRepository(ISparkStore store, string? defaultBranch, CoverageSummary? latest = null)
    {
        using var seed = store.OpenSession();
        await seed.StoreAsync(new Repository
        {
            GitHubId = RepoId,
            Name = "repo",
            FullName = "org/repo",
            OwnerLogin = "org",
            DefaultBranch = defaultBranch,
            LatestCoverage = latest,
        }, RepositoryId);
        await seed.SaveChangesAsync();
    }

    /// <summary>Seeds a commit plus one finalized, complete build, and returns the commit document id.</summary>
    private async Task<string> SeedCoveredCommit(
        ISparkStore store, string sha, string branch, bool fromFork, int? pullRequestNumber = null, long runId = 1)
    {
        var prSegment = fromFork ? pullRequestNumber : null;
        var commitId = Commit.DocumentId(EForgeProvider.GitHub, RepoId, sha, prSegment);
        var buildId = Build.DocumentId(EForgeProvider.GitHub, RepoId, sha, runId, 1, prSegment);
        var sessionId = $"s{runId}";
        var reportName = UploadAttachments.ReportName(sessionId, 0, "lcov.info");

        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new Commit
            {
                Repository = RepositoryId,
                Sha = sha,
                Branch = branch,
                PullRequestNumber = pullRequestNumber,
                ContributedFromFork = fromFork,
                AuthoredAt = DateTimeOffset.UtcNow.AddMinutes(-runId),
            }, commitId);

            var build = new Build
            {
                Commit = commitId,
                CiRunId = runId,
                CiRunAttempt = 1,
                Run = Build.ComposeRun(runId, 1),
                CreatedAtUtc = DateTime.UtcNow,
                Sessions = [new BuildSession { SessionId = sessionId, RootDir = "/w", RawFileNames = [reportName] }],
            };
            await seed.StoreAsync(build, buildId);
            await RunData.Entities.StoreAsync(seed, seed.GetId(build)!, reportName, new MemoryStream(Encoding.UTF8.GetBytes(Lcov)), null, CancellationToken.None);
            await RunData.Entities.StoreAsync(seed, seed.GetId(build)!, UploadAttachments.FileListName(sessionId), new MemoryStream(Encoding.UTF8.GetBytes(FileList)), null, CancellationToken.None);
            await seed.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
        {
            var services = new ServiceCollection()
                .AddSingleton(store).AddAppSession(session, Services)
                .AddSingleton<ICoverageParserFactory, CoverageParserFactory>()
                .AddSingleton<CodeCoverage.Webhooks.CoverageWebhookPublisher>()
                .AddSingleton(typeof(ILogger<>), typeof(NullLogger<>))
                .BuildServiceProvider();
            await ActivatorUtilities.CreateInstance<ParseSessionRecipient>(services)
                .HandleAsync(new ParseSessionMessage { BuildId = buildId, SessionId = sessionId });
        }

        using (var session = store.OpenSession())
        {
            var build = await session.LoadAsync<Build>(buildId);
            await BuildFinalizer.Finalize(session, new ScriptedDiffService(), build, "Explicit", CancellationToken.None);
            await session.SaveChangesAsync();
        }

        return commitId;
    }

    private async Task Assemble(ISparkStore store, string commitId)
    {
        await WaitForConsistencyAsync();
        using var session = store.OpenSession();
        await CommitAssemblerTests.CreateAssembler(Services, store, session, new ScriptedDiffService()).AssembleAsync(commitId);
        await session.SaveChangesAsync();
        await WaitForConsistencyAsync();
    }

    private static async Task<Repository> LoadRepository(ISparkStore store)
    {
        using var session = store.OpenSession();
        return await session.LoadAsync<Repository>(RepositoryId);
    }

    // ── Promotion ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Fork_coverage_never_becomes_the_repository_headline()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: "master");

        // The fork's branch is literally the default branch name — the ordinary case for a
        // contributor who forked and committed on main. The guard must not depend on the name.
        var commitId = await SeedCoveredCommit(store, new string('f', 40), "master", fromFork: true, pullRequestNumber: 42);
        await Assemble(store, commitId);

        var repository = await LoadRepository(store);
        repository.LatestCoverage.Should().BeNull();
        repository.LatestCoverageSha.Should().BeNull();
    }

    [Fact]
    public async Task The_same_commit_promotes_when_it_is_not_from_a_fork()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: "master");

        var sha = new string('e', 40);
        var commitId = await SeedCoveredCommit(store, sha, "master", fromFork: false);
        await Assemble(store, commitId);

        var repository = await LoadRepository(store);
        repository.LatestCoverage.Should().NotBeNull();
        repository.LatestCoverageSha.Should().Be(sha);
    }

    /// <summary>
    /// A repository that has never had coverage still takes its first number from any branch.
    /// </summary>
    /// <remarks>
    /// ⚠️ <b>This is deliberate, not a hole.</b> Somebody who has just wired up coverage sees a
    /// number rather than a blank badge, and the next default-branch build corrects it. It was
    /// briefly removed on 2026-09-21 as part of "fixing the promote bug" and restored the same day:
    /// the actual defect was the <c>DefaultBranch is null</c> arm, which on an OIDC-provisioned
    /// repository is permanent rather than first-time-only, and that is fixed by backfilling the
    /// default branch instead.
    /// <para>
    /// Removing it would also have bought nothing: <c>ContributedFromFork</c> is tested first and
    /// structurally, so an untrusted upload never reaches this comparison.
    /// </para>
    /// </remarks>
    [Fact]
    public async Task A_never_covered_repository_takes_its_first_coverage_from_any_branch()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: "master", latest: null);

        var commitId = await SeedCoveredCommit(store, new string('b', 40), "feature/x", fromFork: false);
        await Assemble(store, commitId);

        var repository = await LoadRepository(store);
        repository.LatestCoverage.Should().NotBeNull();
    }

    /// <summary>
    /// Once it HAS coverage, a non-default branch no longer moves it. The courtesy is first-time
    /// only — this is the pair that proves it is a one-shot and not a permanently open door.
    /// </summary>
    [Fact]
    public async Task Once_covered_a_non_default_branch_no_longer_moves_the_headline()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: "master",
            latest: new CoverageSummary { LinesCovered = 10, LinesCoverable = 10 });

        var commitId = await SeedCoveredCommit(store, new string('b', 40), "feature/x", fromFork: false);
        await Assemble(store, commitId);

        var repository = await LoadRepository(store);
        // Untouched: still the seeded 10/10, not the feature branch's 1/2.
        repository.LatestCoverage!.LinesCovered.Should().Be(10);
        repository.LatestCoverageSha.Should().BeNull();
    }

    [Fact]
    public async Task An_unknown_default_branch_still_promotes_so_a_repository_is_never_badge_less()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: null);

        var commitId = await SeedCoveredCommit(store, new string('c', 40), "feature/x", fromFork: false);
        await Assemble(store, commitId);

        var repository = await LoadRepository(store);
        repository.LatestCoverage.Should().NotBeNull();
    }

    // ── Baseline ────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Fork_coverage_is_never_selected_as_a_comparison_baseline()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: "master");

        // A covered fork commit on the default branch name, assembled so it is genuinely usable —
        // it is rejected for its provenance, not for being unusable.
        var forkCommitId = await SeedCoveredCommit(store, new string('f', 40), "master", fromFork: true, pullRequestNumber: 9, runId: 1);
        await Assemble(store, forkCommitId);

        var head = new Commit { Repository = RepositoryId, Sha = new string('9', 40), Branch = "master" };
        using var session = store.OpenSession();
        var resolver = ActivatorUtilities.CreateInstance<BaseResolver>(
            new ServiceCollection()
                .AddSingleton(store).AddAppSession(session, Services)
                .AddSingleton<IForgeIntegrationResolver>(new ScriptedDiffService())
                .AddSingleton(typeof(ILogger<>), typeof(NullLogger<>))
                .BuildServiceProvider());

        var resolved = await resolver.ResolveAsync(await LoadRepository(store), head, declaredBaseSha: null, CancellationToken.None);

        resolved.Mode.Should().Be(ResolvedBase.None);
        resolved.ResolvedSha.Should().BeNull();
    }

    [Fact]
    public async Task An_equivalent_first_party_commit_IS_selected_as_a_baseline()
    {
        var store = Store;
        await SeedRepository(store, defaultBranch: "master");

        var baseSha = new string('a', 40);
        var baseCommitId = await SeedCoveredCommit(store, baseSha, "master", fromFork: false, runId: 1);
        await Assemble(store, baseCommitId);

        var head = new Commit { Repository = RepositoryId, Sha = new string('9', 40), Branch = "master" };
        using var session = store.OpenSession();
        var resolver = ActivatorUtilities.CreateInstance<BaseResolver>(
            new ServiceCollection()
                .AddSingleton(store).AddAppSession(session, Services)
                .AddSingleton<IForgeIntegrationResolver>(new ScriptedDiffService())
                .AddSingleton(typeof(ILogger<>), typeof(NullLogger<>))
                .BuildServiceProvider());

        var resolved = await resolver.ResolveAsync(await LoadRepository(store), head, declaredBaseSha: null, CancellationToken.None);

        resolved.ResolvedSha.Should().Be(baseSha);
    }

    // ── The absent field ───────────────────────────────────────────────────────

    /// <summary>
    /// A commit stored before <c>ContributedFromFork</c> existed is still listed.
    /// </summary>
    /// <remarks>
    /// <para>
    /// ⚠️ <b>This is the test that was missing, and its absence shipped a bug.</b> The exclusions
    /// were written as <c>!c.ContributedFromFork</c>, which reads as obviously correct for a
    /// non-nullable bool — but the index map runs over stored JSON, every existing commit document
    /// has no such property, and an absent field does not satisfy an equality in RavenDB. So the
    /// predicate matched <b>none</b> of them and blanked the commit list, history chart, sparklines,
    /// branch list and branch badge for every pre-existing repository.
    /// </para>
    /// <para>
    /// Every other test here passed throughout, because a fixture that constructs a
    /// <c>Commit</c> always writes the field. The only way to catch it is to store a document that
    /// genuinely lacks it, which is what the patch below does — seeding <c>false</c> would
    /// reproduce nothing.
    /// </para>
    /// </remarks>
    [SkippableFact]
    public async Task A_commit_written_before_the_field_existed_is_still_listed()
    {
        // A document without the field is RavenDB's: a relational row has the column, and its default (#777).
        Skip.IfNot(Store.ProviderName == SparkStoreProviders.RavenDb, "A document that lacks a field exists only on RavenDB.");
        var store = Store;
        await SeedRepository(store, defaultBranch: "master");

        var sha = new string('7', 40);
        var commitId = Commit.DocumentId(EForgeProvider.GitHub, RepoId, sha);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new Commit
            {
                Repository = RepositoryId,
                Sha = sha,
                Branch = "master",
                AuthoredAt = DateTimeOffset.UtcNow,
                Coverage = new CoverageSummary { LinesCovered = 1, LinesCoverable = 2 },
            }, commitId);
            await seed.SaveChangesAsync();
        }

        // Make it an OLD document: remove the property entirely, as every commit
        // written before this field existed has it removed by never having had it.
        var patch = store.AsRavenStore().Operations.Send(new Raven.Client.Documents.Operations.PatchByQueryOperation(
            new Raven.Client.Documents.Queries.IndexQuery
            {
                Query = "from Commits update { delete this.ContributedFromFork; }",
            }));
        // Proves the patch actually removed something: without this the test could pass
        // vacuously against a document that still carries the field.
        var patched = patch.WaitForCompletion<Raven.Client.Documents.Operations.BulkOperationResult>(
            TimeSpan.FromSeconds(30));
        patched.Total.Should().Be(1);
        await WaitForConsistencyAsync();

        using var session = store.OpenSession();
        var spark = session;
        var listed = await spark.ToListAsync(spark.Query<CodeCoverage.Indexes.VCommit, CodeCoverage.Indexes.Commits_ByRepository>()
            .Where(c => c.Repository == RepositoryId && c.ContributedFromFork != true));

        listed.Should().Contain(c => c.Sha == sha);
    }

    // ── Provenance ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_fork_upload_without_a_pull_request_number_is_refused_rather_than_stored_as_first_party()
    {
        var request = new UploadIngestRequest(
            Repository: new Repository { GitHubId = RepoId },
            CommitSha: new string('a', 40),
            Branch: "feature/x", PullRequestNumber: null, BaseRef: null, PrBaseSha: null, ParentSha: null,
            RunId: 1, RunAttempt: 1, Workflow: null, EventName: null, JobName: null, Flags: null,
            RootDir: null, FileList: null, Partial: false, CarryForward: null, BaseSha: null,
            Files: [], ContributedFromFork: true);

        var store = Store;
        using var session = store.OpenSession();
        var ingestor = ActivatorUtilities.CreateInstance<UploadIngestor>(
            new ServiceCollection()
                .AddAppSession(session, Services)
                .AddSingleton<MintPlayer.Spark.Messaging.Abstractions.IMessageBus>(new SilentMessageBus())
                .AddSingleton(typeof(ILogger<>), typeof(NullLogger<>))
                .BuildServiceProvider());

        await new Func<Task>(() => ingestor.IngestAsync(request)).Should().ThrowExactlyAsync<ArgumentException>();
    }

    /// <summary>The ingestor never reaches a broadcast in these tests; this only satisfies the ctor.</summary>
    private sealed class SilentMessageBus : MintPlayer.Spark.Messaging.Abstractions.IMessageBus
    {
        // Routes the options overload onto the three this fake records, so it sees every publish.
        public Task BroadcastAsync<TMessage>(TMessage message, MintPlayer.Spark.Messaging.Abstractions.BroadcastOptions options, CancellationToken cancellationToken = default)
            => options.DeduplicationKey is { } key ? BroadcastOnceAsync(message, key, cancellationToken)
             : options.Delay is { } delay ? DelayBroadcastAsync(message, delay, cancellationToken)
             : BroadcastAsync(message, cancellationToken);

        public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    [Fact]
    public void Fork_and_first_party_document_ids_cannot_collide_for_the_same_sha()
    {
        var sha = new string('a', 40);

        var firstParty = Commit.DocumentId(EForgeProvider.GitHub, RepoId, sha);
        var fork = Commit.DocumentId(EForgeProvider.GitHub, RepoId, sha, 42);

        fork.Should().NotBe(firstParty);
        fork.Should().Contain("/pr/42/");
        firstParty.Should().NotContain("/pr/");
    }
}

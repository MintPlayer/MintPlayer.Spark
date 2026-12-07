using MintPlayer.Spark.Abstractions.Storage;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Ingestion;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Messaging.Abstractions;
using Xunit;

namespace CodeCoverage.Tests.Ingestion;

/// <summary>
/// The flag list is a caller-chosen document multiplier, so it is bounded.
/// </summary>
/// <remarks>
/// <para>
/// ⚠️ The parser writes one <c>FileCoverage</c> per file <b>per flag</b>, on top of the build-level
/// one — so a session naming F flags over N files produces <c>N × (1 + F)</c> documents, and nothing
/// bounds N. On the anonymous fork endpoint every part of that was caller-controlled and free.
/// </para>
/// <para>
/// This was shipped unbounded and found by investigating storage cost rather than by any test —
/// which is the point of pinning it: the multiplier is invisible at the upload site, three files
/// away from where the documents are actually written.
/// </para>
/// </remarks>
public class UploadFlagBoundsTests : CoverageTest
{
    private const long RepoId = 8100;
    private static readonly string Sha = new('a', 40);

    private static UploadIngestRequest Request(Repository repository, string? flags, bool fromFork) => new(
        Repository: repository,
        CommitSha: Sha,
        Branch: "feature/x",
        PullRequestNumber: fromFork ? 7 : null,
        BaseRef: null, PrBaseSha: null, ParentSha: null,
        RunId: 1, RunAttempt: 1, Workflow: null, EventName: null, JobName: null,
        Flags: flags,
        RootDir: null, FileList: null, Partial: false, CarryForward: null, BaseSha: null,
        Files: Array.Empty<IFormFile>(),
        ContributedFromFork: fromFork);

    private async Task<string[]> FlagsOfAsync(ISparkStore store, string? flags, bool fromFork)
    {
        // The upload endpoint hands the ingestor a stored repository: the commit refers to its id, a foreign key on a
        // relational store.
        var repositoryId = Repository.DocumentId(EForgeProvider.GitHub, RepoId);
        using (var seed = store.OpenSession())
        {
            if (await seed.LoadAsync<Repository>(repositoryId) is null)
            {
                await seed.StoreAsync(new Repository
                {
                    GitHubId = RepoId,
                    FullName = "acme/widget",
                    Name = "widget",
                    OwnerLogin = "acme",
                }, repositoryId);
                await seed.SaveChangesAsync();
            }
        }

        using var session = store.OpenSession();
        var repository = (await session.LoadAsync<Repository>(repositoryId))!;
        var ingestor = ActivatorUtilities.CreateInstance<UploadIngestor>(
            new ServiceCollection()
                .AddAppSession(session, Services)
                .AddSingleton<IMessageBus>(new SilentBus())
                .AddSingleton(typeof(ILogger<>), typeof(NullLogger<>))
                .BuildServiceProvider());

        var result = await ingestor.IngestAsync(Request(repository, flags, fromFork));

        using var verify = store.OpenSession();
        var build = await verify.LoadAsync<Build>(result.BuildId);
        return build.Sessions.Single(s => s.SessionId == result.SessionId).Flags;
    }

    [Fact]
    public async Task A_fork_upload_cannot_multiply_documents_with_a_long_flag_list()
    {
        var store = Store;
        var flags = string.Join(',', Enumerable.Range(0, 200).Select(i => $"flag{i}"));

        var stored = await FlagsOfAsync(store, flags, fromFork: true);

        stored.Length.Should().Be(4);
    }

    [Fact]
    public async Task A_first_party_upload_is_bounded_too_just_far_more_generously()
    {
        var store = Store;
        var flags = string.Join(',', Enumerable.Range(0, 200).Select(i => $"flag{i}"));

        var stored = await FlagsOfAsync(store, flags, fromFork: false);

        stored.Length.Should().Be(32);
    }

    /// <summary>
    /// The paired negative: an ordinary flag list is untouched. Without this, a cap of zero would
    /// pass the two tests above while silently deleting a shipped feature.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task An_ordinary_flag_list_passes_through_unchanged(bool fromFork)
    {
        var store = Store;

        var stored = await FlagsOfAsync(store, "unit,integration", fromFork);

        stored.Should().Equal(["unit", "integration"]);
    }

    /// <summary>
    /// Duplicates compose the same document id, so they were never extra documents — but they are
    /// extra work, and de-duplicating keeps the cap meaningful rather than spendable on repeats.
    /// </summary>
    [Fact]
    public async Task Duplicate_flags_collapse()
    {
        var store = Store;

        var stored = await FlagsOfAsync(store, "unit,unit,UNIT, unit ", fromFork: false);

        stored.Should().Equal(["unit"]);
    }

    [Fact]
    public async Task No_flags_is_still_no_flags()
    {
        var store = Store;

        (await FlagsOfAsync(store, null, fromFork: false)).Should().BeEmpty();
        (await FlagsOfAsync(store, "  ,  ,", fromFork: false)).Should().BeEmpty();
    }

    private sealed class SilentBus : IMessageBus
    {
        // Routes the options overload onto the three this fake records, so it sees every publish.
        public Task BroadcastAsync<TMessage>(TMessage message, BroadcastOptions options, CancellationToken cancellationToken = default)
            => options.DeduplicationKey is { } key ? BroadcastOnceAsync(message, key, cancellationToken)
             : options.Delay is { } delay ? DelayBroadcastAsync(message, delay, cancellationToken)
             : BroadcastAsync(message, cancellationToken);

        public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }
}

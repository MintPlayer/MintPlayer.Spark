using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Abstractions;
using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Ingestion;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Messaging.Abstractions;
using Xunit;

namespace CodeCoverage.Tests.Ingestion;

/// <summary>
/// The only path in the application that destroys coverage data.
/// <para>
/// Everything else in this feature was built so that losing access to a repository destroys
/// nothing — a transfer, an uninstall, even a deletion on GitHub only disconnects. That makes this
/// the one place where a mistake is unrecoverable, and it had no test: the sweep sits on an id
/// convention (everything under a repository descends from <c>Commits/{repoGitHubId}/{sha}</c>)
/// rather than on a query, so it is exactly the kind of code that keeps working until someone adds
/// a document type whose id does not follow the rule.
/// </para>
/// </summary>
public class DeleteRepositoryDataRecipientTests : CoverageTest
{
    private const long RepoId = 4242;
    private const long OtherRepoId = 9999;
    private const string Sha = "0123456789abcdef0123456789abcdef01234567";

    private DeleteRepositoryDataRecipient CreateRecipient(ISparkSession session)
        => CreateRecipient(session, out _);

    /// <summary>
    /// <paramref name="bus"/> receives the continuation the recipient re-queues when a repository
    /// is too large to finish in one message. Tests that seed less than
    /// <c>MaxDeletesPerMessage</c> documents should find it empty — a continuation for a
    /// repository that is already fully deleted would loop forever.
    /// </summary>
    private DeleteRepositoryDataRecipient CreateRecipient(ISparkSession session, out RecordingMessageBus bus)
    {
        bus = new RecordingMessageBus();

        var services = new ServiceCollection();
        services.AddLogging(l => l.SetMinimumLevel(LogLevel.None));
        AddAppSession(services, session);
        services.AddSingleton<IMessageBus>(bus);
        services.AddScoped<DeleteRepositoryDataRecipient>();
        return services.BuildServiceProvider().GetRequiredService<DeleteRepositoryDataRecipient>();
    }

    /// <summary>Records broadcasts instead of queueing them, so a test can see the continuation.</summary>
    private sealed class RecordingMessageBus : IMessageBus
    {
        // Routes the options overload onto the three this fake records, so it sees every publish.
        public Task BroadcastAsync<TMessage>(TMessage message, BroadcastOptions options, CancellationToken cancellationToken = default)
            => options.DeduplicationKey is { } key ? BroadcastOnceAsync(message, key, cancellationToken)
             : options.Delay is { } delay ? DelayBroadcastAsync(message, delay, cancellationToken)
             : BroadcastAsync(message, cancellationToken);

        public List<object?> Broadcast { get; } = [];

        public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default)
        {
            Broadcast.Add(message);
            return Task.CompletedTask;
        }

        public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default)
            => BroadcastAsync(message, cancellationToken);

        public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default)
            => BroadcastAsync(message, cancellationToken);
    }

    /// <summary>
    /// Seeds one repository with the full spread of document types beneath it, plus a second
    /// repository whose documents must survive — a prefix sweep that is one character too greedy
    /// would take neighbours with it, and only a neighbour can catch that.
    /// </summary>
    private static async Task SeedAsync(ISparkSession session, RepositoryConnection connection)
    {
        // The tokens below belong to acme's account, which a relational store requires to exist.
        await session.StoreAsync(new Account
        {
            GitHubId = 1,
            Provider = EForgeProvider.GitHub,
            Login = "acme",
            Type = "Organization",
        }, Account.DocumentId(EForgeProvider.GitHub, 1));

        foreach (var (id, name) in new[] { (RepoId, "doomed"), (OtherRepoId, "innocent") })
        {
            await session.StoreAsync(new Repository
            {
                GitHubId = id,
                Name = name,
                FullName = $"acme/{name}",
                OwnerLogin = "acme",
                Connection = id == RepoId ? connection : RepositoryConnection.Connected,
            }, Repository.DocumentId(EForgeProvider.GitHub, id));

            var commitId = Commit.DocumentId(EForgeProvider.GitHub, id, Sha);
            await session.StoreAsync(new Commit
            {
                Sha = Sha,
                Repository = Repository.DocumentId(EForgeProvider.GitHub, id),
                FirstSeenAtUtc = DateTimeOffset.UtcNow,
            }, commitId);

            var buildId = Build.DocumentId(EForgeProvider.GitHub, id, Sha, 7, 1);
            await session.StoreAsync(new Build { Commit = commitId, CiRunId = 7, CiRunAttempt = 1 }, buildId);
            await session.StoreAsync(new FileCoverage(), FileCoverage.DocumentId(buildId, "src/a.cs"));
            await session.StoreAsync(new BuildTreeSummary(), BuildTreeSummary.DocumentId(buildId));
            await session.StoreAsync(new CommitAssembly(), CommitAssembly.DocumentId(commitId));
            await session.StoreAsync(new PullRequestFeedback
            {
                Repository = Repository.DocumentId(EForgeProvider.GitHub, id),
                PullRequestNumber = 3,
            }, PullRequestFeedback.DocumentId(EForgeProvider.GitHub, id, 3));

            await session.StoreAsync(new RepositoryManifest
            {
                Repository = Repository.DocumentId(EForgeProvider.GitHub, id),
            }, RepositoryManifest.DocumentId(EForgeProvider.GitHub, id));

            await session.StoreAsync(new ApiToken
            {
                Scope = "Repository",
                RepositoryIds = [Repository.DocumentId(EForgeProvider.GitHub, id)],
                Account = Id<Account>.FromTrusted(Account.DocumentId(EForgeProvider.GitHub, 1)),
                CreatedAtUtc = DateTime.UtcNow,
                Hash = $"hash{id}",
            }, ApiToken.NewDocumentId());
        }

        await session.SaveChangesAsync();
    }

    /// <summary>
    /// ⚠️ Composed from the id helper, never spelled literally.
    /// </summary>
    /// <remarks>
    /// These assertions used to read <c>$"commits/{RepoId}/"</c>. The forge segment made that
    /// prefix match nothing, so the test asserting that a reconnected repository keeps its history
    /// failed — and the mirror-image assertion, that a deleted repository's history is gone, would
    /// have passed for the wrong reason: zero documents under a prefix that cannot match. That is
    /// exactly the silent failure the recipient's own literal prefix would have caused in
    /// production.
    /// </remarks>
    private static string CommitPrefix(long repositoryId)
        => Commit.DocumentId(EForgeProvider.GitHub, repositoryId, string.Empty);

    private static string FeedbackPrefix(long repositoryId)
    {
        var id = PullRequestFeedback.DocumentId(EForgeProvider.GitHub, repositoryId, 0);
        return id[..(id.LastIndexOf('/') + 1)];
    }

    private static async Task<int> CountUnderAsync<T>(ISparkStore store, string prefix) where T : class
    {
        using var session = store.OpenSession();
        var n = 0;
        await foreach (var _ in session.StreamStartingWithAsync<T>(prefix))
            n++;
        return n;
    }

    [Fact]
    public async Task Deleting_a_disconnected_repository_leaves_nothing_of_it_behind()
    {
        var store = Store;
        using (var seed = store.OpenSession())
            await SeedAsync(seed, RepositoryConnection.Disconnected);
        await WaitForConsistencyAsync();

        using (var session = store.OpenSession())
        {
            await CreateRecipient(session).HandleAsync(new DeleteRepositoryDataMessage
            {
                RepositoryGitHubId = RepoId,
                RequestedByUserId = "users/1",
            });
        }

        (await CountUnderAsync<Commit>(store, CommitPrefix(RepoId))).Should().Be(0);
        (await CountUnderAsync<PullRequestFeedback>(store, FeedbackPrefix(RepoId))).Should().Be(0);

        using var verify = store.OpenSession();
        (await verify.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId))).Should().BeNull();
        // Its dependency-graph manifest goes with it; the other repository's stays.
        (await verify.LoadAsync<RepositoryManifest>(RepositoryManifest.DocumentId(EForgeProvider.GitHub, RepoId))).Should().BeNull();
        (await verify.LoadAsync<RepositoryManifest>(RepositoryManifest.DocumentId(EForgeProvider.GitHub, OtherRepoId))).Should().NotBeNull();
        (await verify.ToListAsync(verify.Query<ApiToken>()
            
            .Where(t => t.Hash == $"hash{RepoId}")
            )).Should().BeEmpty();
    }

    /// <summary>
    /// A repository small enough to finish in one message must NOT re-queue itself.
    /// <para>
    /// The sweep hands the queue back by broadcasting the same message again when it hits its
    /// per-message budget, which is what stops a huge repository from blocking the PR comments it
    /// shares a queue with. Getting the budget check wrong in the other direction is worse than
    /// slow: a continuation queued after everything is already deleted would find the repository
    /// gone, re-queue, and spin forever on the publishing queue.
    /// </para>
    /// </summary>
    [Fact]
    public async Task A_repository_that_fits_in_one_message_is_not_requeued()
    {
        var store = Store;
        using (var seed = store.OpenSession())
            await SeedAsync(seed, RepositoryConnection.Disconnected);
        await WaitForConsistencyAsync();

        using (var session = store.OpenSession())
        {
            var recipient = CreateRecipient(session, out var bus);
            await recipient.HandleAsync(new DeleteRepositoryDataMessage
            {
                RepositoryGitHubId = RepoId,
                RequestedByUserId = "users/1",
            });

            bus.Broadcast.Should().BeEmpty();
        }
    }

    [Fact]
    public async Task Another_repositorys_documents_are_untouched()
    {
        var store = Store;
        using (var seed = store.OpenSession())
            await SeedAsync(seed, RepositoryConnection.Disconnected);
        await WaitForConsistencyAsync();

        var before = await CountUnderAsync<Commit>(store, CommitPrefix(OtherRepoId));

        using (var session = store.OpenSession())
        {
            await CreateRecipient(session).HandleAsync(new DeleteRepositoryDataMessage
            {
                RepositoryGitHubId = RepoId,
                RequestedByUserId = "users/1",
            });
        }

        (await CountUnderAsync<Commit>(store, CommitPrefix(OtherRepoId))).Should().Be(before);

        using var verify = store.OpenSession();
        (await verify.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, OtherRepoId))).Should().NotBeNull();
        (await verify.ToListAsync(verify.Query<ApiToken>()
            
            .Where(t => t.Hash == $"hash{OtherRepoId}")
            )).Should().NotBeEmpty();
    }

    /// <summary>
    /// The re-check that makes the queue safe. A delete is authorized against a disconnected
    /// repository, but it is applied later — and in between an upload or an `added` may have
    /// reconnected it. Deleting a live repository's history is not recoverable, so the recipient
    /// refuses rather than trusting the message.
    /// </summary>
    [Fact]
    public async Task A_repository_that_reconnected_before_the_message_was_applied_is_not_deleted()
    {
        var store = Store;
        using (var seed = store.OpenSession())
            await SeedAsync(seed, RepositoryConnection.Connected);
        await WaitForConsistencyAsync();

        using (var session = store.OpenSession())
        {
            await CreateRecipient(session).HandleAsync(new DeleteRepositoryDataMessage
            {
                RepositoryGitHubId = RepoId,
                RequestedByUserId = "users/1",
            });
        }

        using var verify = store.OpenSession();
        (await verify.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, RepoId))).Should().NotBeNull();
        (await CountUnderAsync<Commit>(store, CommitPrefix(RepoId))).Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task Deleting_a_repository_that_is_already_gone_is_a_no_op()
    {
        var store = Store;
        using var session = store.OpenSession();

        await CreateRecipient(session).HandleAsync(new DeleteRepositoryDataMessage
        {
            RepositoryGitHubId = 123456,
            RequestedByUserId = "users/1",
        });
    }

    /// <summary>
    /// A token serving several repositories survives the deletion of one of them, minus that entry.
    /// </summary>
    /// <remarks>
    /// ⚠️ The other tests here seed one repository per token, so deleting it empties the list and
    /// the token is removed — which means they exercise the delete arm and never the shrink. This is
    /// the case that distinguishes them, and the one with real consequences: revoking a credential
    /// because ONE of its repositories was deleted would break CI on the others, silently, for
    /// repositories nobody touched.
    /// </remarks>
    [Fact]
    public async Task Deleting_one_repository_shrinks_a_multi_repository_token_rather_than_revoking_it()
    {
        var store = Store;
        using (var seed = store.OpenSession())
        {
            await SeedAsync(seed, RepositoryConnection.Disconnected);
            await seed.StoreAsync(new ApiToken
            {
                Scope = "Repository",
                // Lower case, as every store gives the ids back; the recipient matches them without case.
                RepositoryIds = [
                    Repository.DocumentId(EForgeProvider.GitHub, RepoId).ToLowerInvariant(),
                    Repository.DocumentId(EForgeProvider.GitHub, OtherRepoId).ToLowerInvariant(),
                ],
                Account = Id<Account>.FromTrusted(Account.DocumentId(EForgeProvider.GitHub, 1)),
                CreatedAtUtc = DateTime.UtcNow,
                Hash = "hash-multi",
            }, ApiToken.NewDocumentId());
            await seed.SaveChangesAsync();
        }
        await WaitForConsistencyAsync();

        using (var session = store.OpenSession())
        {
            await CreateRecipient(session).HandleAsync(new DeleteRepositoryDataMessage
            {
                RepositoryGitHubId = RepoId,
                RequestedByUserId = "users/1",
            });
        }

        using var verify = store.OpenSession();
        var survivor = (await verify.ToListAsync(verify.Query<ApiToken>().Where(t => t.Hash == "hash-multi"))).SingleOrDefault();

        survivor.Should().NotBeNull();
        survivor!.RepositoryIds.Should().Equal([Repository.DocumentId(EForgeProvider.GitHub, OtherRepoId).ToLowerInvariant()]);
        // Still repository-scoped: an emptied list would silently WIDEN it to account scope, which
        // is the opposite of what deleting a repository should mean.
        survivor.Scope.Should().Be("Repository");
    }
}

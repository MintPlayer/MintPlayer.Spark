using CodeCoverage.Entities;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using MintPlayer.SourceGenerators.Attributes;
using CodeCoverage.Indexes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;

namespace CodeCoverage.MergeQueue;

// ── The checks a repository has seen (merge-queue PRD §11, O38, D107–D109) ─────────────────────────────────────────
//
// Three sources feed one writer: the check webhooks (CheckReported, raised by each forge's normaliser), the queue's own
// check reads (the same event, through the engine's outbox), and a backfill over the default branch and the open pull
// requests (RefreshKnownChecksMessage). Each source already skips names that are known and fresh, so the writer is
// reached once per name per day at most, and re-checks against the stored list before it writes.

public interface IKnownChecksRecorder
{
    /// <summary>
    /// Adds the checks in <paramref name="reported"/> that are new to the repository, or refreshes those a day stale
    /// (<see cref="ForgeCheck.Due"/>), keeping the newest <see cref="ForgeCheck.MaxKnown"/>. Writes nothing when nothing is
    /// due, or when the repository does not exist.
    /// </summary>
    Task RecordAsync(string repositoryId, IEnumerable<ForgeCheck> reported, CancellationToken cancellationToken = default);
}

/// <inheritdoc cref="IKnownChecksRecorder"/>
/// <remarks>
/// <para>
/// ⚠️ <b>A patch, never a save of the loaded repository.</b> Repository is rewritten by every upload (its headline
/// coverage) and by every reconcile; a load-modify-save here would put back whatever those wrote in between. The patch
/// merges into <see cref="Repository.KnownChecks"/> of the stored document at the save, and a save that lost a race
/// runs it again on what won (#756 A2), so two recorders racing on one repository both land.
/// </para>
/// </remarks>
[Register(typeof(IKnownChecksRecorder), ServiceLifetime.Scoped)]
public partial class KnownChecksRecorder : IKnownChecksRecorder
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly TimeProvider time;

    /// <summary>
    /// Upserts <paramref name="checks"/> into <paramref name="repository"/>'s list by <c>Id</c>: a later
    /// <c>LastSeenUtc</c> wins, a known kind, App slug or App id and a set <c>OnPullRequest</c> are never cleared, and
    /// beyond <paramref name="max"/> the oldest <c>LastSeenUtc</c> goes.
    /// </summary>
    /// <returns>Whether the list changed. It depends on the stored list and the arguments alone, so a retry repeats it.</returns>
    internal static bool Upsert(Repository repository, IReadOnlyList<ForgeCheck> checks, int max)
    {
        var list = repository.KnownChecks ?? [];
        var changed = repository.KnownChecks is null;
        foreach (var seen in checks)
        {
            var found = list.FirstOrDefault(known => string.Equals(known.Id, seen.Id, StringComparison.Ordinal));
            if (found is null)
            {
                list.Add(new ForgeCheck
                {
                    Id = seen.Id,
                    Name = seen.Name,
                    Kind = seen.Kind,
                    AppSlug = seen.AppSlug,
                    AppId = seen.AppId,
                    LastSeenUtc = seen.LastSeenUtc,
                    OnPullRequest = seen.OnPullRequest,
                });
                changed = true;
                continue;
            }
            if (seen.LastSeenUtc > found.LastSeenUtc)
                changed |= Set(found.LastSeenUtc, seen.LastSeenUtc, v => found.LastSeenUtc = v);
            if (seen.Kind is not null)
                changed |= Set(found.Kind, seen.Kind, v => found.Kind = v);
            if (seen.AppSlug is not null)
                changed |= Set(found.AppSlug, seen.AppSlug, v => found.AppSlug = v);
            if (seen.AppId is not null)
                changed |= Set(found.AppId, seen.AppId, v => found.AppId = v);
            if (seen.OnPullRequest)
                changed |= Set(found.OnPullRequest, true, v => found.OnPullRequest = v);
            changed |= Set(found.Name, seen.Name, v => found.Name = v);
        }
        if (list.Count > max)
        {
            list = [.. list.OrderByDescending(known => known.LastSeenUtc).Take(max)];
            changed = true;
        }
        repository.KnownChecks = list;
        return changed;
    }

    private static bool Set<T>(T current, T value, Action<T> assign)
    {
        if (EqualityComparer<T>.Default.Equals(current, value))
            return false;
        assign(value);
        return true;
    }

    public async Task RecordAsync(string repositoryId, IEnumerable<ForgeCheck> reported, CancellationToken cancellationToken = default)
    {
        var repository = await session.LoadAsync<Repository>(repositoryId, cancellationToken);
        if (repository is null) return;

        var due = ForgeCheck.Due(repository.KnownChecks, reported, time.GetUtcNow().UtcDateTime);
        if (due.Count == 0) return;

        // The patch must be this session's only write to the repository. A document saved before KnownChecks existed
        // loads with an empty list, which the session counts as a change, and a patch of a document the session would
        // also save is refused. Evicting also keeps a caller's earlier load of it (the refresh) from being saved.
        session.Evict(repository);
        session.Patch<Repository>(repositoryId, stored => Upsert(stored, due, ForgeCheck.MaxKnown));
        await session.SaveChangesAsync(cancellationToken);
    }
}

/// <summary>Writes the check a forge reported down as one the exclusion lists may pick (§11 D108 (a), (b)).</summary>
public partial class KnownChecksRecipient : IRecipient<ForgeWebhookMessage<CheckReported>>
{
    [Inject] private readonly IKnownChecksRecorder recorder;

    public Task HandleAsync(ForgeWebhookMessage<CheckReported> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        return recorder.RecordAsync(evt.RepositoryId,
            [
                new ForgeCheck
                {
                    Name = evt.Name,
                    Kind = evt.Kind,
                    AppSlug = evt.AppSlug,
                    AppId = evt.AppId,
                    OnPullRequest = evt.OnPullRequest,
                },
            ],
            cancellationToken);
    }
}

/// <summary>
/// Reads the checks that reported on one repository's default branch and open pull requests into
/// <see cref="Repository.KnownChecks"/> (merge-queue PRD §11, D109); handled by <see cref="RefreshKnownChecksRecipient"/>.
/// </summary>
/// <remarks>
/// On <see cref="CoverageQueues.Publishing"/> because it calls the forge, like <c>ScanRepositoryManifestsMessage</c>.
/// Always broadcast with <see cref="DailyKey"/>, so a second reconcile on the same day queues nothing.
/// </remarks>
[MessageQueue(CoverageQueues.Publishing)]
public sealed record RefreshKnownChecksMessage
{
    /// <summary>The repository document id, e.g. <c>Repositories/github/123</c>.</summary>
    public required string RepositoryId { get; init; }

    /// <summary>One backfill per repository per UTC day.</summary>
    public static string DailyKey(string repositoryId, DateTimeOffset now) => $"known-checks-{repositoryId}-{now.UtcDateTime:yyyy-MM-dd}";
}

/// <summary>
/// The backfill (§11 D109): one forge read per repository, through <see cref="IForgeMergeQueue.GetReportedCheckNamesAsync"/>.
/// A repository whose forge has no merge queue, or that is disconnected or archived, is skipped; so is one the forge
/// refuses, which the next nightly reconcile tries again.
/// </summary>
public partial class RefreshKnownChecksRecipient : IRecipient<RefreshKnownChecksMessage>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IEnumerable<IForgeMergeQueue> forgeQueues;
    [Inject] private readonly IKnownChecksRecorder recorder;
    [Inject] private readonly ILogger<RefreshKnownChecksRecipient> logger;

    public async Task HandleAsync(RefreshKnownChecksMessage message, CancellationToken cancellationToken = default)
    {
        var repository = await session.LoadAsync<Repository>(message.RepositoryId, cancellationToken);
        if (repository is null || repository.Connection == RepositoryConnection.Disconnected || repository.Archived) return;
        if (forgeQueues.FirstOrDefault(q => q.Provider == repository.Provider) is not { } queue) return;

        IReadOnlyList<ForgeReportedCheck> reported;
        try
        {
            reported = await queue.GetReportedCheckNamesAsync(repository, cancellationToken);
        }
        catch (Exception ex) when (ex is ForgeAccessDeniedException or ForgeRequestException)
        {
            // Not worth a redelivery: the webhooks and the queue's own reads keep the list growing meanwhile.
            logger.LogWarning(ex, "Could not read the reported checks of {Repository}", repository.FullName);
            return;
        }

        await recorder.RecordAsync(repository.Id.Value,
            reported.Select(check => new ForgeCheck
            {
                Name = check.Name,
                Kind = check.Kind,
                AppSlug = check.AppSlug,
                AppId = check.AppId,
                OnPullRequest = check.OnPullRequest,
            }),
            cancellationToken);
    }
}

public interface IKnownChecksScheduler
{
    /// <summary>
    /// Queues <see cref="RefreshKnownChecksMessage"/> for every connected, unarchived repository of
    /// <paramref name="account"/>, at most once per repository per UTC day. Never throws: a failure here must not undo the
    /// reconcile that called it.
    /// </summary>
    /// <param name="waitForIndex">True right after the caller saved repositories it may have just created.</param>
    Task ScheduleAccountAsync(Account account, bool waitForIndex, CancellationToken cancellationToken = default);
}

/// <summary>
/// The scheduled half of the backfill (§11 D109): after every account reconcile, the nightly sweep and the one an
/// installation change queues. The same per-repository fan-out as <c>ManifestScanScheduler</c>, kept apart from it
/// because the two features have nothing else in common.
/// </summary>
[Register(typeof(IKnownChecksScheduler), ServiceLifetime.Scoped)]
public partial class KnownChecksScheduler : IKnownChecksScheduler
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ILogger<KnownChecksScheduler> logger;

    public async Task ScheduleAccountAsync(Account account, bool waitForIndex, CancellationToken cancellationToken = default)
    {
        try
        {
            var ownerKey = account.OwnerKey;
            var query = waitForIndex
                ? session.Query<VRepository, Repositories_Overview_View>(TimeSpan.FromSeconds(15))
                : session.Query<VRepository, Repositories_Overview_View>();

            var repositories = await session.ToListAsync(query
                .Where(r => r.OwnerKey == ownerKey)
                .Take(1024), cancellationToken);

            var now = DateTimeOffset.UtcNow;
            var queued = 0;
            foreach (var repository in repositories)
            {
                if (repository.Id is not { } repositoryId
                    || repository.Connection == RepositoryConnection.Disconnected || repository.Archived) continue;

                await messageBus.BroadcastOnceAsync(
                    new RefreshKnownChecksMessage { RepositoryId = repositoryId },
                    RefreshKnownChecksMessage.DailyKey(repositoryId, now),
                    cancellationToken);
                queued++;
            }

            logger.LogDebug("Queued known-check refreshes for {Count} repositories of {Login}", queued, account.Login);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The nightly sweep tries again tomorrow; the reconcile that called this has already saved.
            logger.LogWarning(ex, "Could not queue known-check refreshes for {Login}", account.Login);
        }
    }
}

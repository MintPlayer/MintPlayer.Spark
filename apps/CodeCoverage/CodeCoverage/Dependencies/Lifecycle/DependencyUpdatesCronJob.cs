using CodeCoverage.Entities;
using CodeCoverage.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Cron;
using MintPlayer.Spark.Messaging.Abstractions;

namespace CodeCoverage.Dependencies.Lifecycle;

/// <summary>
/// The scheduled half of the dependency updater (Q8, R16): every ten minutes, each repository whose settings turn the feature
/// on gets its onboarding pull request when it has none, and its scheduled run when its slot is due. Both are deduplicated per
/// repository (<c>BroadcastOnceAsync</c>: one onboarding attempt a day, one run per slot), so a tick that runs twice, or two
/// hosts, start nothing twice.
/// </summary>
/// <remarks>
/// The settings decide here; the file's opt-out and schedule parts (D-P13) are the ones the saga last read into the run
/// document, so no tick reads a file of every repository. A file that turns the feature off ends the run at its start.
/// </remarks>
public partial class DependencyUpdatesCronJob : ISparkCronJob
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly ILogger<DependencyUpdatesCronJob> logger;

    public static string CronSchedule => "*/10 * * * *";

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        using var requestScope = session.IgnoreMaxRequests();
        var accountsRows = await session.ToListAsync(session.Query<Indexes.VAccount, Indexes.Accounts_Overview_View>()
            .Where(a => a.Connection != RepositoryConnection.Disconnected)
            .Take(1024), cancellationToken);
        var accounts = await session.LoadDocumentsAsync<Account>(accountsRows.Select(r => r.Id), cancellationToken);
        var now = time.GetUtcNow();
        foreach (var account in accounts)
        {
            if (cancellationToken.IsCancellationRequested) break;
            try
            {
                await ScheduleAccountAsync(account, now, cancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Dependency updates: could not schedule the repositories of {Login}", account.Login);
            }
        }
    }

    private async Task ScheduleAccountAsync(Account account, DateTimeOffset now, CancellationToken ct)
    {
        var ownerKey = account.OwnerKey;
        var repositoriesRows = await session.ToListAsync(session.Query<Indexes.VRepository, Indexes.Repositories_Overview_View>()
            .Where(r => r.OwnerKey == ownerKey)
            .Take(1024), ct);
        var repositories = await session.LoadDocumentsAsync<Repository>(repositoriesRows.Select(r => r.Id), ct);
        var enabled = repositories.Where(r => !r.Id.IsEmpty && r.DefaultBranch is not null && r.Connection != RepositoryConnection.Disconnected && !r.Archived
            && Repository.ResolveDependencyUpdates(r, account)).ToList();
        if (enabled.Count == 0) return;
        var runs = await session.LoadAsync<DependencyUpdateRun>(enabled.Select(r => DependencyUpdateRun.ForRepository(r.Id.Value)), ct);
        foreach (var repository in enabled)
        {
            var run = runs.GetValueOrDefault(DependencyUpdateRun.ForRepository(repository.Id.Value));
            // R23: onboarding is event-driven (the switch's after-commit hook). This is only the daily fallback: a blocked
            // onboarding (a permission not accepted yet), and one the event could not do (no default branch yet when the
            // switch was flipped). An owner-closed onboarding is filtered by OnboardAsync itself (P15), not here.
            if (run is null || run.Onboarding is EDependencyOnboarding.None or EDependencyOnboarding.Blocked)
            {
                await messageBus.BroadcastOnceAsync(new DependencyUpdateSignalMessage { RepositoryId = repository.Id.Value, Kind = EDependencySignal.Onboard },
                    $"dependency-onboard:{repository.Id}:{now.UtcDateTime:yyyy-MM-dd}", ct);
            }
            if (run?.FileDisabled == true) continue;

            var schedule = DependencySlots.Effective(repository, account, run);
            var (due, key) = DependencySlots.Due(schedule, now, repository.Id.Value);
            if (!due) continue;
            await messageBus.BroadcastOnceAsync(new DependencyUpdateSignalMessage
            {
                RepositoryId = repository.Id.Value, Kind = EDependencySignal.Trigger, Trigger = EDependencyRunTrigger.Scheduled,
            }, key, ct);
            // #568 D13: each supported release line gets its own run in the same slot (the lines the last run read).
            foreach (var line in run?.FileLines ?? [])
                await messageBus.BroadcastOnceAsync(new DependencyUpdateSignalMessage
                {
                    RepositoryId = repository.Id.Value, Line = line, Kind = EDependencySignal.Trigger, Trigger = EDependencyRunTrigger.Scheduled,
                }, $"{key}:{line}", ct);
        }
    }
}

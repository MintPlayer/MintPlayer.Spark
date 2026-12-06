using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark;
using CodeCoverage.Indexes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Cron;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Asks GitHub, nightly, what each installation can actually see, and makes our documents agree.
/// <para>
/// Webhooks are the fast path and this is the one that makes the system self-healing. A webhook
/// pipeline has no way back from a delivery it never received: the state is simply wrong from then
/// on, silently and permanently, which is exactly how a repository transferred out of the
/// organization went on being advertised for weeks. Anything that reconciles against the source of
/// truth recovers from a missed delivery on its next run, whatever caused the miss — a dropped
/// event, an outage, a bug in a handler, or a repository that changed while the app was down.
/// </para>
/// </summary>
public partial class ReconcileForgeStateCronJob : ISparkCronJob
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IForgeIntegrationResolver forges;
    [Inject] private readonly Dependencies.IManifestScanScheduler manifestScans;
    [Inject] private readonly ILogger<ReconcileForgeStateCronJob> logger;
    // Nullable so the generated constructor keeps its old shape for callers that construct it
    // directly; the running app always resolves one.
    [Inject] private readonly MintPlayer.Spark.Messaging.Abstractions.IMessageBus? messageBus;
    // Nullable for the same reason.
    [Inject] private readonly MergeQueue.IKnownChecksScheduler? knownChecks;

    /// <summary>03:20 UTC. Nightly is enough: the webhook path handles the timely case, and this
    /// only has to catch what that path lost.</summary>
    public static string CronSchedule => "20 3 * * *";

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        // ⚠️ Selected on the NEUTRAL field, not on `InstallationId`. An installation is GitHub's
        // mechanism for granting access, and querying it here made the nightly sweep skip every
        // account on any other forge — silently, since an empty result is indistinguishable from
        // nothing needing work.
        //
        // `!= Disconnected` rather than `== Connected`: an absent field does not satisfy an equality
        // in RavenDB, so equality would skip every account written before the field existed.
        var accounts = await session.ToListAsync(session.Query<VAccount, Accounts_Overview_View>()
            .Where(a => a.Connection != RepositoryConnection.Disconnected)
            .Take(1024), cancellationToken);

        if (accounts.Count == 0)
            return;

        // One save per account (below) plus the reconciles' own reads: bounded by the Take above,
        // not by the default per-session budget of 30.
        using var requestScope = session.IgnoreMaxRequests();

        var reconciled = 0;
        foreach (var listed in accounts)
        {
            if (cancellationToken.IsCancellationRequested) break;

            // Reloaded rather than used as listed. A tracked id is served from the session without a
            // request; after a failed account has cleared the session (below), it is fetched again,
            // because an entity from before the clear is no longer tracked and its changes would
            // never be saved.
            if (listed.Id is not { } listedId) continue;
            var account = await session.LoadAsync<Account>(listedId, cancellationToken);
            if (account is null) continue;

            // One account failing must not cost every account behind it in the list its sweep.
            try
            {
                var connected = await ConnectedRepositoriesAsync(account, cancellationToken);
                await forges.For(account.Provider).ReconcileAsync(account, cancellationToken);
                var lost = connected
                    .Where(r => r.Connection == RepositoryConnection.Disconnected)
                    .Select(r => r.Id.Value)
                    .OfType<string>()
                    .ToList();

                // Each account is its own unit of work. A single save after the loop persisted
                // whatever a failing reconcile had written into the session before it threw — a
                // half-applied reconcile, saved as though it were a whole one.
                await session.SaveChangesAsync(cancellationToken);
                reconciled++;

                // Repositories this pass found no access to lose their commit-graph mirror (#504,
                // PRD §5.2). After the save, so a failed reconcile deletes nothing.
                if (messageBus is not null && lost.Count > 0)
                    await CommitGraph.CommitGraphDeletion.RequestAsync(session, messageBus, lost, "reconcile", cancellationToken);

                // Nightly manifest rescan (dependency-updates PRD §6.3), once the account's
                // repositories are current. Never throws; a scan that finds nothing changed is cheap.
                await manifestScans.ScheduleAccountAsync(account, waitForIndex: false, cancellationToken);

                // Nightly backfill of the checks the merge queue's exclusion lists pick from (merge-queue PRD §11,
                // D109), at most once per repository per day. Never throws.
                if (knownChecks is not null)
                    await knownChecks.ScheduleAccountAsync(account, waitForIndex: false, cancellationToken);
            }
            catch (Exception ex)
            {
                // Everything pending belongs to this account alone, since every earlier one was
                // saved; clearing discards exactly its partial changes.
                session.Clear();
                logger.LogWarning(ex, "Reconciling {Login} failed; the other accounts continue", account.Login);
            }
        }

        logger.LogInformation("Reconciled {Reconciled} of {Total} installed accounts", reconciled, accounts.Count);
    }

    /// <summary>
    /// The account's connected repositories, tracked by the session before the reconcile runs.
    /// </summary>
    /// <remarks>
    /// Whichever forge's reconcile runs, it changes these same instances, since the session hands out one instance per
    /// id. So the ones whose <c>Connection</c> reads <c>Disconnected</c> afterwards are the ones it disconnected, which
    /// keeps this forge-neutral without the reconciler reporting them. It used to read RavenDB's pending changes
    /// (<c>WhatChanged</c>), which the store-neutral session does not offer (#756 M8).
    /// </remarks>
    private async Task<List<Repository>> ConnectedRepositoriesAsync(Account account, CancellationToken cancellationToken)
    {
        var accountId = account.Id.Value;
        var ownerKey = account.OwnerKey;
        // Loaded, so tracked: the reconcile changes these same instances, and their Connection afterwards is its answer.
        var rows = await session.ToListAsync(session.Query<VRepository, Repositories_Overview_View>()
            .Where(r => (r.Account == accountId || r.OwnerKey == ownerKey) && r.Connection != RepositoryConnection.Disconnected)
            .Take(1024), cancellationToken);
        return await session.LoadDocumentsAsync<Repository>(rows.Select(r => r.Id), cancellationToken);
    }
}

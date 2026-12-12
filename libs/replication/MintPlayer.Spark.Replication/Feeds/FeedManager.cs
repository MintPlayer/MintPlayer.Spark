using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Replication.Capture;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Registry;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Feeds;

/// <summary>
/// Keeps this module's place in the replication registry (D11) and runs its side of every pair it owns:
/// <list type="bullet">
///   <item>registers the module, with the copies it keeps, and again whenever the registry lost it;</item>
///   <item>reads which modules copy which of its collections, checks each projection against its own types, and hands the
///   valid feeds to the capture;</item>
///   <item>chooses ETL or HTTP per consumer, with hysteresis (D13), and deploys or removes the ETL tasks (fixes F-D, F-E);</item>
///   <item>reconciles each feed when it first sees it, when its projection or mode changes, on schedule, and once after
///   every start of the process (D8); a row repaired twice in a row is a fidelity error (D16).</item>
/// </list>
/// The pair's mode, its reason and its errors are written to the registry.
/// </summary>
[Register(ServiceLifetime.Singleton)]
[Register(typeof(ISparkReplicationControl), ServiceLifetime.Singleton, Forward = true)]
[Register(typeof(IHostedService), ServiceLifetime.Singleton, Mode = ERegistrationMode.TryAddEnumerable, Forward = true)]
internal sealed partial class FeedManager : BackgroundService, ISparkReplicationControl
{
    [Inject] private readonly IOptions<SparkReplicationOptions> options;
    [Inject] private readonly IReplicationRegistry registry;
    [Inject] private readonly ReplicaCopies copies;
    [Inject] private readonly OwnerFeeds feeds;
    [Inject] private readonly OwnerSources sources;
    [Inject] private readonly EtlFeeds etl;
    [Inject] private readonly FeedAuthorization authorization;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IServiceScopeFactory scopeFactory;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly ILogger<FeedManager> logger;

    private readonly HashSet<string> reconciledSinceStart = new(StringComparer.OrdinalIgnoreCase);
    private readonly SemaphoreSlim tickGate = new(1, 1);
    private volatile bool reconcileRequested;
    private bool registered;

    private string Me => options.Value.ModuleName;

    /// <inheritdoc />
    public async Task ReconcileNowAsync(CancellationToken cancellationToken = default)
    {
        reconcileRequested = true;
        await TickAsync(cancellationToken);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(options.Value.FeedCheckInterval, time);
        do
        {
            try
            {
                await TickAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Replication feed check failed; retrying in {Interval}", options.Value.FeedCheckInterval);
            }
        }
        while (await WaitAsync(timer, stoppingToken));
    }

    private static async Task<bool> WaitAsync(PeriodicTimer timer, CancellationToken stoppingToken)
    {
        try
        {
            return await timer.WaitForNextTickAsync(stoppingToken);
        }
        catch (OperationCanceledException)
        {
            return false;
        }
    }

    /// <summary>One pass over the registry. Also what the tests call to move replication forward without waiting.</summary>
    internal async Task TickAsync(CancellationToken cancellationToken)
    {
        await tickGate.WaitAsync(cancellationToken);
        try
        {
            if (!registered || await registry.FindAsync(Me, cancellationToken) is null)
            {
                await registry.RegisterAsync(Describe(), cancellationToken);
                registered = true;
                logger.LogInformation("Registered module {Module} with {Count} replicated collection(s)", Me, copies.All.Count);
            }

            var modules = await registry.ListAsync(cancellationToken);
            var etlAvailable = options.Value.AllowEtl && await etl.IsAvailableAsync(cancellationToken);
            var plans = new List<PairPlan>();
            foreach (var consumer in modules.Where(m => !Same(m.Name, Me)))
            {
                var wanted = consumer.Feeds.Where(f => Same(f.SourceModule, Me)).ToList();
                if (wanted.Count > 0)
                    plans.Add(await PlanAsync(consumer, wanted, etlAvailable, cancellationToken));
            }

            feeds.Set(plans.SelectMany(p => p.Feeds).ToList());
            await etl.RemoveAllExceptAsync(
                plans.Where(p => p.Mode == ReplicationMode.Etl).Select(p => p.Consumer.Name.ToLowerInvariant()).ToHashSet(StringComparer.Ordinal),
                cancellationToken);

            var requested = reconcileRequested;
            reconcileRequested = false;
            foreach (var plan in plans)
                await ReconcileAsync(plan, requested, cancellationToken);
        }
        finally
        {
            tickGate.Release();
        }
    }

    /// <summary>The pair's feeds, checked, and the mode they run in.</summary>
    private sealed record PairPlan(
        RegisteredModule Consumer, IReadOnlyList<OwnerFeed> Feeds, ReplicationMode Mode, PairState State, bool Switched, string ProjectionHash)
    {
        public bool ProjectionChanged => State.ProjectionHash is { } known && known != ProjectionHash;
    }

    private async Task<PairPlan> PlanAsync(RegisteredModule consumer, IReadOnlyList<RegisteredFeed> wanted, bool etlAvailable, CancellationToken cancellationToken)
    {
        // D10, checked at run time: the copy lives in another app, so no analyzer sees both types.
        var errors = new List<string>();
        var valid = new List<(RegisteredFeed Feed, Type Source)>();
        foreach (var feed in wanted)
        {
            if (sources.Resolve(feed.Collection) is not { } type)
            {
                errors.Add($"This module has no collection '{feed.Collection}'.");
                continue;
            }
            if (!await authorization.MayReplicateAsync(consumer.Name, feed.Collection, cancellationToken))
            {
                errors.Add($"{feed.Collection}: security.json grants Module:{consumer.Name} no Replicate/{feed.Collection}.");
                continue;
            }
            var missing = feed.Members.Where(m => type.GetProperty(m.Source) is null).Select(m => m.Source).ToList();
            if (missing.Count > 0)
            {
                errors.Add($"{feed.Collection}: {type.Name} has no {string.Join(", ", missing)}.");
                continue;
            }
            valid.Add((feed, type));
        }
        foreach (var error in errors)
            logger.LogError("Module {Consumer} copies what this module cannot give: {Error}", consumer.Name, error);

        var hash = ProjectionHashOf(valid.Select(v => v.Feed));
        var now = time.GetUtcNow().UtcDateTime;
        var previous = await registry.GetPairAsync(Me, consumer.Name, cancellationToken);
        var (mode, reason, unhealthySince, eligibleSince) = await DecideModeAsync(consumer, valid.Select(v => v.Feed).ToList(), previous, etlAvailable, now, cancellationToken);
        var switched = previous is not null && previous.Mode != mode;
        if (switched)
            logger.LogWarning("Pair {Owner} → {Consumer} switches to {Mode}: {Reason}", Me, consumer.Name, mode, reason);

        var state = await registry.UpdatePairAsync(Me, consumer.Name, current => (current ?? new PairState { Owner = Me, Consumer = consumer.Name, ModeSinceUtc = now }) with
        {
            Mode = mode,
            Reason = reason,
            ModeSinceUtc = current is null || current.Mode != mode ? now : current.ModeSinceUtc,
            EtlUnhealthySinceUtc = unhealthySince,
            EtlEligibleSinceUtc = eligibleSince,
            Errors = errors,
        }, cancellationToken);

        var ownerFeeds = valid.Select(v => new OwnerFeed(consumer.Name, v.Source, v.Feed, mode)).ToList();
        return new PairPlan(consumer, ownerFeeds, mode, state, switched, hash);
    }

    private static string ProjectionHashOf(IEnumerable<RegisteredFeed> feeds)
        => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', feeds.Select(f => f.ProjectionHash).Order(StringComparer.Ordinal)))), 0, 8);

    private async Task<(ReplicationMode Mode, string Reason, DateTime? UnhealthySince, DateTime? EligibleSince)> DecideModeAsync(
        RegisteredModule consumer, IReadOnlyList<RegisteredFeed> valid, PairState? previous, bool etlAvailable, DateTime now, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        string? ineligible =
            !settings.AllowEtl ? "ETL is turned off on this module."
            : !etlAvailable ? "This module's store cannot run RavenDB ETL (another store, or a licence without ETL)."
            : !Same(consumer.StoreProvider, SparkStoreProviders.RavenDb) ? $"The consumer runs on {consumer.StoreProvider}; RavenDB ETL targets only RavenDB."
            : consumer.RavenUrls is not { Length: > 0 } || string.IsNullOrEmpty(consumer.RavenDatabase) ? "The consumer registered no RavenDB location."
            : valid.Count == 0 ? "No valid feed."
            : null;
        if (ineligible is not null)
            return (ReplicationMode.Http, ineligible, null, null);

        if (previous is null || previous.Mode == ReplicationMode.Etl)
        {
            // First sight of an eligible pair, or a pair on ETL: deploy (idempotent), then read the task's health.
            string? problem;
            try
            {
                await etl.DeployAsync(consumer, valid, cancellationToken);
                problem = await etl.CheckAsync(consumer.Name, cancellationToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Could not deploy the ETL task to {Consumer}", consumer.Name);
                problem = $"Deploying ETL failed: {ex.Message}";
            }

            if (previous is null)
                return problem is null
                    ? (ReplicationMode.Etl, "RavenDB ETL.", null, null)
                    : (ReplicationMode.Http, problem, now, now);

            // A copy drifts when two reconciliations in a row repaired rows, the second one after the hysteresis.
            if (previous.DriftSinceUtc is { } driftSince && previous.LastReconciledUtc > driftSince)
                return (ReplicationMode.Http, "The copy drifted: reconciliation repaired rows twice in a row.", null, now);
            DateTime? unhealthySince = problem is null ? null : previous.EtlUnhealthySinceUtc ?? now;
            if (unhealthySince is { } from && now - from >= settings.EtlUnhealthyBeforeSwitch)
                return (ReplicationMode.Http, problem!, null, now);
            return (ReplicationMode.Etl, problem ?? "RavenDB ETL.", unhealthySince, null);
        }

        // On HTTP and eligible: back to ETL once it has been eligible long enough (R7).
        var eligibleSince = previous.EtlEligibleSinceUtc ?? now;
        if (now - eligibleSince < settings.EtlHealthyBeforeSwitch)
            return (ReplicationMode.Http, previous.Reason ?? "Waiting before switching back to ETL.", null, eligibleSince);
        try
        {
            await etl.DeployAsync(consumer, valid, cancellationToken);
            if (await etl.CheckAsync(consumer.Name, cancellationToken) is { } problem)
                return (ReplicationMode.Http, problem, null, now);
            return (ReplicationMode.Etl, "RavenDB ETL.", null, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Could not deploy the ETL task to {Consumer}", consumer.Name);
            return (ReplicationMode.Http, $"Deploying ETL failed: {ex.Message}", null, now);
        }
    }

    private async Task ReconcileAsync(PairPlan plan, bool requested, CancellationToken cancellationToken)
    {
        if (plan.Feeds.Count == 0)
            return;
        var settings = options.Value;
        var now = time.GetUtcNow().UtcDateTime;
        var state = plan.State;
        // A drifting ETL pair is checked again after the hysteresis rather than an hour later (D13).
        var interval = state.Mode == ReplicationMode.Etl && state.DriftSinceUtc is not null ? settings.EtlUnhealthyBeforeSwitch : settings.ReconcileInterval;

        // ETL loads a new task's rows itself; HTTP needs reconciliation for that (the initial load is one, D8).
        var firstSight = state.LastReconciledUtc is null;
        var due = requested
            || plan.ProjectionChanged
            || plan.Switched && plan.Mode == ReplicationMode.Http
            || firstSight && plan.Mode == ReplicationMode.Http
            || plan.Mode == ReplicationMode.Http && !reconciledSinceStart.Contains(plan.Consumer.Name)
            || state.LastReconciledUtc is { } last && now - last >= interval;
        if (!due)
        {
            if (firstSight)
                await registry.UpdatePairAsync(Me, plan.Consumer.Name, current => current! with { LastReconciledUtc = now, ProjectionHash = plan.ProjectionHash }, cancellationToken);
            return;
        }

        var repaired = new List<string>();
        try
        {
            using var scope = scopeFactory.CreateScope();
            var reconciler = scope.ServiceProvider.GetRequiredService<Reconciler>();
            foreach (var feed in plan.Feeds)
                repaired.AddRange((await reconciler.ReconcileAsync(feed, cancellationToken)).Repaired);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Could not reconcile {Consumer} now; retrying on the next check", plan.Consumer.Name);
            return;
        }

        reconciledSinceStart.Add(plan.Consumer.Name);
        var again = repaired.Intersect(state.RepairedIds, StringComparer.Ordinal).ToList();
        foreach (var row in again)
            logger.LogError("{Row} differs again right after its repair: {Consumer}'s copy cannot hold this module's value (D16)", row, plan.Consumer.Name);

        await registry.UpdatePairAsync(Me, plan.Consumer.Name, current => current! with
        {
            LastReconciledUtc = now,
            ProjectionHash = plan.ProjectionHash,
            DriftSinceUtc = current.Mode == ReplicationMode.Etl && repaired.Count > 0 ? current.DriftSinceUtc ?? now : null,
            LastRepairs = repaired.Count,
            RepairedIds = repaired.Take(PairState.MaxRepairedIds).ToList(),
            FidelityErrors = again.Take(PairState.MaxRepairedIds).ToList(),
        }, cancellationToken);
    }

    /// <summary>This module, as the registry knows it.</summary>
    private RegisteredModule Describe()
    {
        var settings = options.Value;
        return new RegisteredModule
        {
            Name = settings.ModuleName,
            Url = settings.ModuleUrl,
            CertificateThumbprint = Thumbprint(settings.ClientCertificate),
            StoreProvider = store.ProviderName,
            RavenUrls = etl.Location?.Urls,
            RavenDatabase = etl.Location?.Database,
            Feeds = copies.All.Select(c => c.ToFeed()).ToList(),
            RegisteredAtUtc = time.GetUtcNow().UtcDateTime,
        };
    }

    private static string? Thumbprint(SparkReplicationCertificateOptions certificate)
    {
        if (!string.IsNullOrEmpty(certificate.Thumbprint))
            return certificate.Thumbprint;
        if (string.IsNullOrEmpty(certificate.CertificateFile))
            return null;
        // SHA-256, as the validator pins it (X509Certificate2.Thumbprint is SHA-1 and would never match).
        using var loaded = X509CertificateLoader.LoadPkcs12FromFile(certificate.CertificateFile, certificate.CertificatePassword);
        return loaded.GetCertHashString(HashAlgorithmName.SHA256);
    }

    private static bool Same(string? a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
}

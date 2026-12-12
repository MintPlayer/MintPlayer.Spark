using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Settings;
using MintPlayer.Spark.Abstractions.Storage;
using SeoTester.Entities;
using SeoTester.LookupReferences;
using SeoTester.Messaging;
using SeoTester.Settings;

namespace SeoTester.Monitoring;

/// <summary>
/// The monitoring sweep (<c>docs/seo_analyzer_PRD.md</c> §4.3 "Monitoring", F9, D11, D12): the sites whose
/// <see cref="Site.NextMonitoringRunAtUtc"/> has come, among those the monitoring gate admits, each get one
/// <see cref="MonitoredAuditMessage"/> per slot (<c>BroadcastOnceAsync</c>, CodeCoverage's
/// <c>ManifestScanScheduler</c> pattern) and their next slot. The message's recipient starts the audit through
/// <c>AuditStarter</c>, under the same gates, quota and cool-down as a member's click.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MonitoringScheduler
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IMessageBus bus;
    [Inject] private readonly ISparkSettings settings;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly ILogger<MonitoringScheduler> logger;

    /// <summary>Dispatches up to <paramref name="batch"/> due slots; returns how many.</summary>
    public async Task<int> DispatchDueAsync(int batch, CancellationToken cancellationToken)
    {
        var gate = await settings.GetAsync(SeoSettings.Monitoring, cancellationToken);
        if (gate == SeoFeatureScope.Off)
            return 0;

        var now = time.GetUtcNow().UtcDateTime;
        using var session = store.OpenSession();
        IReadOnlyList<string> scheduled = [MonitoringSchedule.Weekly, MonitoringSchedule.Monthly];
        // Not stale: a slot advanced by the previous sweep must not be dispatched again (its key would dedupe it, but
        // then the slot would never advance).
        var query = session.Query<Site>(TimeSpan.FromSeconds(10))
            .Where(s => s.NextMonitoringRunAtUtc <= now && scheduled.Contains(s.Monitoring!));
        if (gate == SeoFeatureScope.VerifiedOnly)
            query = query.Where(s => s.IsVerified);
        var due = await session.ToListAsync(query.OrderBy(s => s.NextMonitoringRunAtUtc).Take(batch), cancellationToken);

        foreach (var site in due)
        {
            // Untracked: the only write is the patch below, so the save never writes back a site as this sweep read it.
            session.Evict(site);
            var slot = site.NextMonitoringRunAtUtc!.Value;
            await bus.BroadcastOnceAsync(new MonitoredAuditMessage(site.Id.Value, slot), MonitoringPlan.SlotKey(site.Id.Value, slot), cancellationToken);
            // A patch of the one field: the sweep never writes back a profile edit or a verification it did not read.
            session.PatchSet<Site, DateTime?>(site.Id.Value, s => s.NextMonitoringRunAtUtc, MonitoringPlan.NextAfter(site.Monitoring, slot, now));
        }
        if (due.Count > 0)
        {
            await session.SaveChangesAsync(cancellationToken);
            logger.LogInformation("Dispatched {Count} scheduled audits", due.Count);
        }
        return due.Count;
    }
}

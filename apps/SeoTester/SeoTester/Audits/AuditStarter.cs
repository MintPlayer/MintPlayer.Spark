using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Organizations;
using MintPlayer.Spark.Settings;
using MintPlayer.Spark.Settings.Quotas;
using MintPlayer.Spark.Abstractions.Storage;
using SeoTester.Catalogue;
using SeoTester.Entities;
using SeoTester.LookupReferences;
using SeoTester.Messaging;
using SeoTester.Settings;

namespace SeoTester.Audits;

/// <summary>What starting an audit did.</summary>
/// <param name="Joined">An audit of the same origin was running in an organization of the caller's, which they joined (D17).</param>
public sealed record AuditStartResult(string RunId, bool Joined);

/// <summary>
/// <c>StartAudit</c> and <c>StartFullCrawl</c> (<c>docs/seo_analyzer_PRD.md</c> §4.3, §6, D11, D14, D17, D18, D37).
/// The caller's role on the site (Member) was checked by the action's row rule. In order:
/// <list type="number">
/// <item>a full-site crawl needs a verified site and the deep-crawl gate;</item>
/// <item>an audit of the same origin running in an organization where the caller is a Member or more is
/// <b>joined</b>: no quota, no cool-down, no new run;</item>
/// <item>an unverified target in its cool-down (6 h, across all users) is refused with 429;</item>
/// <item>the caller's quota (<c>audits</c>, <c>verified-audits</c> or <c>full-crawls</c>) is consumed, or 429;</item>
/// <item>the run (limits and scoring snapshot fixed now), the cool-down, the log entry and the first pipeline message
/// (<see cref="SiteProbeMessage"/>) are saved in one commit.</item>
/// </list>
/// Every start, join and refusal is written to the abuse log.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class AuditStarter
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageOutbox outbox;
    [Inject] private readonly ISparkOrganizations organizations;
    [Inject] private readonly ISparkQuotas quotas;
    [Inject] private readonly ISparkSettings settings;
    [Inject] private readonly CatalogueSnapshots snapshots;
    [Inject] private readonly AuditLog auditLog;
    [Inject] private readonly IManager manager;
    [Inject] private readonly TimeProvider time;

    public Task<AuditStartResult> StartAsync(Site site, string userId, bool fullCrawl, CancellationToken cancellationToken)
        => StartAsync(site, userId, fullCrawl, scheduled: false, cancellationToken);

    /// <param name="scheduled">
    /// A monitoring slot (F9) started it on behalf of <paramref name="userId"/>, the member who scheduled it: the same
    /// gates, quota (<c>verified-audits</c> counts scheduled runs, §6) and cool-down; the log entry says "scheduled".
    /// </param>
    public async Task<AuditStartResult> StartAsync(Site site, string userId, bool fullCrawl, bool scheduled, CancellationToken cancellationToken)
    {
        var deepGate = await settings.GetAsync(SeoSettings.DeepCrawl, cancellationToken);
        var deep = deepGate.Admits(site.IsVerified);

        if (fullCrawl && !(site.IsVerified && deep))
        {
            await auditLog.WriteAsync(AuditLogKinds.GateRefused, userId, site, runId: null, detail: "full crawl", cancellationToken);
            throw new SparkValidationException(manager.GetTranslatedMessage(site.IsVerified ? "seo.fullCrawlOff" : "seo.fullCrawlNeedsVerified"));
        }

        if (await JoinAsync(site, userId, fullCrawl, cancellationToken) is { } joined)
            return joined;

        var now = time.GetUtcNow().UtcDateTime;
        TargetCooldown? cooldown = null;
        if (!site.IsVerified)
        {
            cooldown = await session.LoadAsync<TargetCooldown>(TargetCooldown.IdFor(site.Host), cancellationToken);
            if (cooldown is { ExpiresAtUtc: { } until } && until > now)
                await RefuseAsync(AuditLogKinds.CoolDownRefused, site, userId,
                    $"{site.Host} was audited recently; again after {until:yyyy-MM-dd HH:mm} UTC.",
                    manager.GetTranslatedMessage("seo.coolDownRefused", site.Host),
                    until - now, cancellationToken);
        }

        var quota = fullCrawl ? SeoQuotas.FullCrawls : site.IsVerified ? SeoQuotas.VerifiedAudits : SeoQuotas.Audits;
        var decision = await quotas.TryConsumeAsync(quota, userId, cancellationToken);
        if (!decision.Allowed)
            await RefuseAsync(AuditLogKinds.QuotaRefused, site, userId,
                $"quota {quota.Name}",
                manager.GetTranslatedMessage(fullCrawl ? "seo.fullCrawlQuotaRefused" : "seo.auditQuotaRefused"),
                decision.RetryAfter, cancellationToken);

        var run = await NewRunAsync(site, userId, deep, fullCrawl, now, cancellationToken);
        await session.StoreAsync(run, cancellationToken);

        if (!site.IsVerified)
        {
            var until = now + await settings.GetAsync(SeoSettings.TargetCoolDown, cancellationToken);
            // Conditional on the version read above (an empty version: "must not exist yet"), so of two starts at the
            // same moment one fails the commit and is refused below. An expired one not yet swept is replaced.
            var version = string.Empty;
            if (cooldown is not null)
            {
                version = session.GetVersion(cooldown) ?? string.Empty;
                session.Evict(cooldown);
            }
            await session.StoreAsync(new TargetCooldown { Host = site.Host, RunId = run.Id.Value, ExpiresAtUtc = until }, version, TargetCooldown.IdFor(site.Host), cancellationToken);
        }

        await session.StoreAsync(await auditLog.EntryAsync(AuditLogKinds.AuditStarted, userId, site, run.Id.Value, fullCrawl ? "full crawl" : scheduled ? "scheduled" : null, cancellationToken), cancellationToken);
        await outbox.EnqueueAsync(new SiteProbeMessage(run.Id.Value), cancellationToken: cancellationToken);
        try
        {
            await session.SaveChangesAsync(cancellationToken);
        }
        catch (SparkStoreConcurrencyException)
        {
            await RefuseAsync(AuditLogKinds.CoolDownRefused, site, userId, $"{site.Host}: a simultaneous start", manager.GetTranslatedMessage("seo.auditRace", site.Host), null, cancellationToken);
        }
        return new AuditStartResult(run.Id.Value, Joined: false);
    }

    /// <summary>Joins an audit of the site's origin running in one of the caller's organizations (Member or more), if any.</summary>
    private async Task<AuditStartResult?> JoinAsync(Site site, string userId, bool fullCrawl, CancellationToken cancellationToken)
    {
        var memberships = await organizations.GetMembershipsAsync(userId, cancellationToken);
        var organizationIds = memberships.Where(m => m.Value >= OrganizationRole.Member).Select(m => m.Key).ToList();
        if (organizationIds.Count == 0)
            return null;

        var origin = site.Origin;
        var inProgress = AuditRunStatus.InProgress;
        var running = await session.ToListAsync(session.Query<AuditRun>(TimeSpan.FromSeconds(5))
            .Where(r => r.Origin == origin && inProgress.Contains(r.Status) && organizationIds.Contains(r.OrganizationId!))
            .OrderByDescending(r => r.StartedAtUtc)
            .Take(10), cancellationToken);
        var run = running.FirstOrDefault(r => !fullCrawl || r.IsFullCrawl);
        if (run is null)
            return null;

        // A patch, not a store of the loaded run: the crawler writes the run concurrently (progress, status), and a
        // whole-document write would put back what this request read.
        session.Evict(run);
        if (!run.Participants.Contains(userId))
            session.PatchAppend<AuditRun, string>(run.Id.Value, r => r.Participants, userId);
        await session.StoreAsync(await auditLog.EntryAsync(AuditLogKinds.AuditJoined, userId, site, run.Id.Value, null, cancellationToken), cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return new AuditStartResult(run.Id.Value, Joined: true);
    }

    private async Task<AuditRun> NewRunAsync(Site site, string userId, bool deep, bool fullCrawl, DateTime now, CancellationToken cancellationToken)
    {
        var probes = await settings.GetAsync(SeoSettings.IntrusiveProbes, cancellationToken);
        var snapshot = await snapshots.CreateAsync(session, cancellationToken);
        return new AuditRun
        {
            SiteId = site.Id.Value,
            OrganizationId = site.OrganizationId,
            Origin = site.Origin,
            Status = AuditRunStatus.Queued,
            Phase = "queued",
            StartedBy = userId,
            Participants = [userId],
            StartedAtUtc = now,
            IsVerified = site.IsVerified,
            DeepCrawl = deep,
            IsFullCrawl = fullCrawl,
            IntrusiveProbes = probes.Admits(site.IsVerified),
            MaxPages = fullCrawl ? await settings.GetAsync(SeoSettings.FullCrawlMaxPages, cancellationToken)
                : await settings.GetAsync(deep ? SeoSettings.VerifiedPagesPerRun : SeoSettings.UnverifiedPagesPerRun, cancellationToken),
            WallTimeMinutes = (int)Math.Ceiling((fullCrawl ? await settings.GetAsync(SeoSettings.FullCrawlWallTime, cancellationToken)
                : await settings.GetAsync(deep ? SeoSettings.VerifiedWallTime : SeoSettings.UnverifiedWallTime, cancellationToken)).TotalMinutes),
            ConnectionsPerHost = await settings.GetAsync(deep ? SeoSettings.VerifiedConnectionsPerHost : SeoSettings.UnverifiedConnectionsPerHost, cancellationToken),
            RenderedSample = await settings.GetAsync(deep ? SeoSettings.VerifiedRenderedSample : SeoSettings.UnverifiedRenderedSample, cancellationToken),
            PsiSample = await settings.GetAsync(deep ? SeoSettings.VerifiedPsiSample : SeoSettings.UnverifiedPsiSample, cancellationToken),
            ScoringSnapshot = snapshot,
            ScoringVersion = snapshot.Version,
        };
    }

    /// <summary>
    /// Logs the refusal (<paramref name="detail"/>, English, for the operator) and answers 429 with the caller's
    /// <paramref name="message"/> (translated) and <c>Retry-After</c>; the SPA says how long to wait.
    /// </summary>
    private async Task RefuseAsync(string kind, Site site, string userId, string detail, string message, TimeSpan? retryAfter, CancellationToken cancellationToken)
    {
        await auditLog.WriteAsync(kind, userId, site, runId: null, detail: detail, cancellationToken);
        throw new SparkThrottledException(message, retryAfter);
    }
}

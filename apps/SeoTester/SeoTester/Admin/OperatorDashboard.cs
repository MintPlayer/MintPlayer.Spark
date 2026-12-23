using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Dashboards;
using MintPlayer.Spark.Organizations.Models;
using SeoTester.Entities;
using SeoTester.LookupReferences;

namespace SeoTester.Admin;

/// <summary>
/// The operator dashboard (<c>docs/seo_analyzer_PRD.md</c> F16, D28) is a package dashboard (#504, D13): a live virtual
/// persistent object (<c>App_Data/Model/OperatorDashboard.json</c>, no documents) that the dashboards package loads,
/// pushes and draws as tiles. <c>Read/OperatorDashboard</c> is granted to <c>dashboards:administrators</c>, which
/// <c>security.json</c> binds to Administrators; its figures are <see cref="OperatorDashboardFigures"/> plus the
/// package's store statistics, and its page lists the abuse log (the <c>audit-log</c> query) under the tiles.
/// </summary>
public sealed partial class OperatorDashboardActions : SparkDashboardActions
{
    public const string TypeName = "OperatorDashboard";
}

/// <summary>
/// Usage, abuse and site figures of the operator dashboard. Read with a raw session on purpose: the operator sees every
/// organization's sites (D28), which no access rule would show. The database's size and collections come from the
/// package's built-in store statistics.
/// </summary>
internal sealed partial class OperatorDashboardFigures : IDashboardProvider
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkStoreStatistics statistics;
    [Inject] private readonly TimeProvider time;

    /// <summary>The sites listed, newest first; the counts cover all of them.</summary>
    public const int MaxSites = 500;

    public async Task FillAsync(DashboardValues values, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var dayAgo = now.AddDays(-1);
        var weekAgo = now.AddDays(-7);

        var collections = (await statistics.GetAsync(cancellationToken)).Collections;
        long Count(Type type)
        {
            var name = store.GetCollectionName(type);
            return collections.FirstOrDefault(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase))?.Documents ?? 0;
        }

        using var session = store.OpenSession();
        var inProgress = AuditRunStatus.InProgress;
        IReadOnlyList<string> refusalKinds = [AuditLogKinds.QuotaRefused, AuditLogKinds.CoolDownRefused, AuditLogKinds.GateRefused];
        var verifiedSites = await session.CountAsync(session.Query<Site>().Where(s => s.IsVerified), cancellationToken);
        var auditsLastDay = await session.CountAsync(session.Query<AuditRun>().Where(r => r.StartedAtUtc >= dayAgo), cancellationToken);
        var weekRuns = await session.ToListAsync(session.Query<AuditRun>().Where(r => r.StartedAtUtc >= weekAgo).Select(r => r.Status).Take(10_000), cancellationToken);
        var running = await session.CountAsync(session.Query<AuditRun>().Where(r => inProgress.Contains(r.Status)), cancellationToken);
        var refusals = await session.ToListAsync(session.Query<AuditLogEntry>()
            .Where(e => e.AtUtc >= weekAgo && refusalKinds.Contains(e.Kind))
            .Select(e => e.Kind).Take(10_000), cancellationToken);

        values
            .Set("Users", Count(typeof(SparkUser)))
            .Set("Organizations", Count(typeof(Organization)))
            .Set("Sites", Count(typeof(Site)))
            .Set("VerifiedSites", verifiedSites)
            .Set("Audits", Count(typeof(AuditRun)))
            .Set("AuditsLastDay", auditsLastDay)
            .Set("AuditsLastWeek", weekRuns.Count)
            .Set("Running", running)
            .Set("AuditsByStatus", weekRuns.GroupBy(s => s).OrderBy(g => g.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count()))
            .Set("Refusals", refusals.GroupBy(k => k).OrderBy(g => g.Key, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count()));

        var sites = await session.ToListAsync(session.Query<Site>().OrderByDescending(s => s.CreatedAtUtc).Take(MaxSites), cancellationToken);
        var organizationIds = sites.Select(s => s.OrganizationId).OfType<string>().Distinct().ToArray();
        var organizations = organizationIds.Length > 0 ? await session.LoadAsync<Organization>(organizationIds, cancellationToken) : new Dictionary<string, Organization?>();
        values.Set("SiteList", sites.Select(s =>
        {
            var organization = s.OrganizationId is { } o && organizations.TryGetValue(o, out var org) ? org : null;
            return new Dictionary<string, object?>
            {
                ["origin"] = s.Origin,
                ["organization"] = organization?.Name,
                ["personal"] = organization is { IsPersonal: true },
                ["verified"] = s.IsVerified,
                ["score"] = s.LatestScore is null ? null : $"{s.LatestScore} {s.LatestGrade}".TrimEnd(),
                ["latestRunAtUtc"] = s.LatestRunAtUtc,
                ["createdAtUtc"] = s.CreatedAtUtc,
            };
        }).ToList());
    }
}

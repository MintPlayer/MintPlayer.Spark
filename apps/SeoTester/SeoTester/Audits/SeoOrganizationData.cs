using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Organizations;
using MintPlayer.Spark.Organizations.Models;
using SeoTester.Entities;

namespace SeoTester.Audits;

/// <summary>
/// D26 for SeoTester: deleting an organization deletes its sites, runs and pages; the personal-data export lists its
/// sites and runs. The abuse log stays (D28, administrators', expiring after a year), and so do the per-host cool-downs
/// (they belong to the target, not to an organization).
/// </summary>
[Register(typeof(IOrganizationDataHandler), ServiceLifetime.Scoped)]
internal sealed partial class SeoOrganizationData : IOrganizationDataHandler
{
    [Inject] private readonly ISparkStore store;

    public string Name => "seotester";

    public async Task<object?> ExportAsync(Organization organization, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        // A string: the rows' OrganizationId is one. Every store compares it ignoring case, so rows of an organization
        // created before #536 ("Organizations/…") still match its lower-case loaded id.
        var organizationId = organization.Id.Value;
        var sites = await StreamAsync(session, session.Query<Site>().Where(s => s.OrganizationId == organizationId), cancellationToken);
        var runs = await StreamAsync(session, session.Query<AuditRun>().Where(r => r.OrganizationId == organizationId), cancellationToken);
        return new
        {
            sites = sites.Select(s => new { s.Id, s.Origin, s.IsVerified, s.VerificationMethod, s.VerifiedAtUtc, s.Monitoring, s.Language, s.PwaProfile, s.CreatedAtUtc }),
            runs = runs.Select(r => new { r.Id, r.SiteId, r.Origin, r.Status, r.StartedAtUtc, r.CompletedAtUtc, r.Score, r.Grade, r.ScoringVersion, r.IsFullCrawl }),
        };
    }

    /// <summary>Idempotent: deletes whatever is left, set-based, collection by collection (pages first).</summary>
    public async Task DeleteAsync(Organization organization, CancellationToken cancellationToken)
    {
        var organizationId = organization.Id.Value;
        using var session = store.OpenSession();
        await session.DeleteWhereAsync<PageResult>(p => p.OrganizationId == organizationId, cancellationToken);
        await session.DeleteWhereAsync<AuditRun>(r => r.OrganizationId == organizationId, cancellationToken);
        await session.DeleteWhereAsync<Site>(s => s.OrganizationId == organizationId, cancellationToken);
    }

    private static async Task<List<T>> StreamAsync<T>(ISparkSession session, IQueryable<T> query, CancellationToken cancellationToken)
    {
        var list = new List<T>();
        await foreach (var result in session.StreamAsync(query, cancellationToken))
            list.Add(result.Document);
        return list;
    }
}

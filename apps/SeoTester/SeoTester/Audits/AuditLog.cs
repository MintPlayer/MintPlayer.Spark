using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Settings;
using SeoTester.Entities;
using SeoTester.Settings;

namespace SeoTester.Audits;

/// <summary>
/// Writes the abuse log (<c>docs/seo_analyzer_PRD.md</c> D28, D37): one <see cref="AuditLogEntry"/> per event, expiring
/// after <see cref="SeoSettings.AuditLogRetention"/>. Its own session and commit, so a refusal is logged even though the
/// request then fails.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class AuditLog
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkSettings settings;
    [Inject] private readonly TimeProvider time;

    public async Task WriteAsync(string kind, string? userId, Site site, string? runId, string? detail, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        await session.StoreAsync(await EntryAsync(kind, userId, site, runId, detail, cancellationToken), cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
    }

    /// <summary>An entry to store in the caller's own unit of work.</summary>
    public async Task<AuditLogEntry> EntryAsync(string kind, string? userId, Site site, string? runId, string? detail, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow().UtcDateTime;
        return new AuditLogEntry
        {
            AtUtc = now,
            Kind = kind,
            UserId = userId,
            OrganizationId = site.OrganizationId,
            SiteId = site.Id.Value,
            Origin = site.Origin,
            RunId = runId,
            Verified = site.IsVerified,
            Detail = detail is { Length: > 500 } ? detail[..500] : detail,
            ExpiresAtUtc = now + await settings.GetAsync(SeoSettings.AuditLogRetention, cancellationToken),
        };
    }
}

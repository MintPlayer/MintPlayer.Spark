using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Organizations;
using MintPlayer.Spark.Organizations.Models;
using SeoTester.Entities;
using SeoTester.LookupReferences;
using SeoTester.Tests._Infrastructure;

namespace SeoTester.Tests.Audits;

/// <summary>
/// D26 for SeoTester (<c>Audits/SeoOrganizationData.cs</c>): an organization's export lists its sites and runs, and its
/// deletion removes its sites, runs and pages, set-based, while another organization's stay. On whichever store
/// <c>SPARK_TEST_DATABASE</c> names (#756 M6: the delete is <see cref="ISparkSession.DeleteWhereAsync{T}"/>).
/// </summary>
[Collection(SeoTesterHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SeoOrganizationDataTests(SeoTesterHostFixture host)
{
    [Fact]
    public async Task Deleting_an_organization_removes_its_sites_runs_and_pages_and_no_other_organizations()
    {
        var gone = await SeedAsync();
        var kept = await SeedAsync();

        await using (var scope = host.Factory.Services.CreateAsyncScope())
            await Handler(scope).DeleteAsync(gone.Organization, CancellationToken.None);

        using var session = host.Store.OpenSession();
        (await session.LoadAsync<Site>(gone.SiteId)).Should().BeNull("the organization's site is deleted");
        (await session.LoadAsync<AuditRun>(gone.RunId)).Should().BeNull("and its run");
        (await session.LoadAsync<PageResult>(gone.PageId)).Should().BeNull("and its page");
        (await session.LoadAsync<Site>(kept.SiteId)).Should().NotBeNull("another organization's site stays");
        (await session.LoadAsync<AuditRun>(kept.RunId)).Should().NotBeNull("and its run");
        (await session.LoadAsync<PageResult>(kept.PageId)).Should().NotBeNull("and its page");
    }

    [Fact]
    public async Task The_export_lists_the_organizations_sites_and_runs_only()
    {
        var mine = await SeedAsync();
        var other = await SeedAsync();
        await host.WaitForIndexesAsync();

        object? export;
        await using (var scope = host.Factory.Services.CreateAsyncScope())
            export = await Handler(scope).ExportAsync(mine.Organization, CancellationToken.None);

        // Ids compared ignoring case: a store keeps a new id in lower case (#536 D7).
        var json = JsonSerializer.Serialize(export).ToLowerInvariant();
        json.Should().Contain(mine.Origin, "the organization's site is exported");
        json.Should().Contain(mine.RunId.ToLowerInvariant(), "and its run");
        json.Should().NotContain(other.Origin, "another organization's site is not");
        json.Should().NotContain(other.RunId.ToLowerInvariant(), "nor its run");
    }

    private static IOrganizationDataHandler Handler(AsyncServiceScope scope)
        => scope.ServiceProvider.GetServices<IOrganizationDataHandler>().Single(h => h.Name == "seotester");

    private async Task<Seeded> SeedAsync()
    {
        var key = Guid.NewGuid().ToString("N");
        var organization = new Organization
        {
            Id = Id<Organization>.FromTrusted($"Organizations/data-{key}"),
            Name = "Data " + key,
        };
        var site = await SeoApi.SeedSiteAsync(host, organization.Id.Value, hostName: $"data-{key[..12]}.example.com");
        var run = new AuditRun
        {
            Id = Id<AuditRun>.FromTrusted($"AuditRuns/{Guid.NewGuid()}"),
            SiteId = site.Id.Value,
            OrganizationId = organization.Id.Value,
            Origin = site.Origin,
            Status = AuditRunStatus.Completed,
        };
        var page = new PageResult
        {
            Id = Id<PageResult>.FromTrusted(PageResult.IdFor(site.Id.Value, site.Origin + "/")),
            RunId = run.Id.Value,
            OrganizationId = organization.Id.Value,
            Url = site.Origin + "/",
            StatusCode = 200,
            ExpiresAtUtc = DateTime.UtcNow.AddDays(7),
        };
        using (var session = host.Store.OpenSession())
        {
            await session.StoreAsync(run);
            await session.StoreAsync(page);
            await session.SaveChangesAsync();
        }
        return new Seeded(organization, site.Origin, site.Id.Value, run.Id.Value, page.Id.Value);
    }

    private sealed record Seeded(Organization Organization, string Origin, string SiteId, string RunId, string PageId);
}

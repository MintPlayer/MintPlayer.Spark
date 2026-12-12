using Microsoft.Extensions.DependencyInjection;
using SeoTester.Entities;
using SeoTester.Migrations;
using SeoTester.Tests._Infrastructure;

namespace SeoTester.Tests.Migrations;

/// <summary>
/// <see cref="M_202612061800_NaturalIdsUnderTheirCollection"/> (#756 M9): the page results and crawl frontiers RavenDB
/// holds under ids outside their collection move under it, with every field, so a run's pages and an unfinished crawl
/// are found again after the deploy.
/// </summary>
/// <remarks>RavenDB only, and so without the <c>Any</c> trait: no other store ever took those ids.</remarks>
[Collection(SeoTesterHostCollection.Name)]
public class NaturalIdsUnderTheirCollectionTests(SeoTesterHostFixture host)
{
    [Fact]
    public async Task Pages_and_frontiers_written_outside_their_collection_move_under_it_with_their_fields()
    {
        host.DatabaseProvider.Should().Be("RavenDB", "only RavenDB took an id outside the collection");
        var site = $"Sites/{Guid.NewGuid()}";
        var run = $"AuditRuns/{Guid.NewGuid()}";
        const string Hash = "0123456789abcdef0123456789abcdef";
        var oldPage = $"{site}/pages/{Hash}";
        var oldFrontier = $"{run}/frontier";
        var expires = DateTime.UtcNow.AddDays(5);
        using (var session = host.Store.OpenSession())
        {
            await session.StoreAsync(new PageResult
            {
                RunId = run,
                Url = "https://a.test/",
                StatusCode = 200,
                ExpiresAtUtc = expires,
            }, oldPage);
            await session.StoreAsync(new CrawlFrontier
            {
                RunId = run,
                StopReason = "limit",
                ExpiresAtUtc = expires,
            }, oldFrontier);
            await session.SaveChangesAsync();
        }

        using (var scope = host.Factory.Services.CreateScope())
            await ActivatorUtilities.CreateInstance<M_202612061800_NaturalIdsUnderTheirCollection>(scope.ServiceProvider).UpAsync(CancellationToken.None);

        using var read = host.Store.OpenSession();
        (await read.LoadAsync<PageResult>(oldPage)).Should().BeNull("the old id is deleted in the save that writes the new one");
        (await read.LoadAsync<CrawlFrontier>(oldFrontier)).Should().BeNull();

        var page = await read.LoadAsync<PageResult>(PageResult.PrefixFor(site) + Hash);
        page.Should().NotBeNull("the new id is the one the builder makes");
        page!.Url.Should().Be("https://a.test/");
        page.RunId.Should().BeEquivalentTo(run);
        page.ExpiresAtUtc!.Value.Should().BeCloseTo(expires, TimeSpan.FromSeconds(1));

        var frontier = await read.LoadAsync<CrawlFrontier>(CrawlFrontier.IdFor(run));
        frontier.Should().NotBeNull();
        frontier!.StopReason.Should().Be("limit");
        frontier.ExpiresAtUtc!.Value.Should().BeCloseTo(expires, TimeSpan.FromSeconds(1));
    }
}

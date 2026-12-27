using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;

namespace MintPlayer.Spark.E2E.Tests.Mintbeats;

/// <summary>Mintbeats's built app starts, renders its home page for a visitor, and keeps songs to itself.</summary>
[Collection(MintbeatsE2ECollection.Name)]
public class MintbeatsSmokeTests(MintbeatsE2ECollectionFixture fixture)
{
    [Fact]
    public async Task A_visitor_sees_the_home_page_and_no_song()
    {
        await using var context = await fixture.Browser.NewContextAsync(new()
        {
            BaseURL = fixture.Host.AppUrl,
            IgnoreHTTPSErrors = true,
            Locale = "en-US",
        });
        var page = await context.NewPageAsync();

        await page.GotoAsync("/");
        await page.GetByRole(AriaRole.Heading, new() { Name = "Welcome to Mintbeats" }).WaitForAsync(new() { Timeout = 30_000 });

        var content = await page.APIRequest.GetAsync($"{fixture.Host.AppUrl}/api/songs/unknown/content");
        content.Status.Should().Be(401);
        var play = await page.APIRequest.GetAsync($"{fixture.Host.AppUrl}/api/play/unknown/token");
        play.Status.Should().Be(404);
    }
}

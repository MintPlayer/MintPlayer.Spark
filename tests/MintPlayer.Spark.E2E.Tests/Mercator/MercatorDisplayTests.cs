using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The Display page, <c>account/display</c> (<c>docs/mercator_styles_symbols_PRD.md</c> D55): opened from the account
/// overview, it shows the line weights as printed until the user chooses otherwise, saves a choice at once, and keeps it
/// across a reload.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorDisplayTests : MercatorBrowserTest
{
    public MercatorDisplayTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    [Fact]
    public async Task A_user_turns_line_weights_off_and_the_choice_survives_a_reload()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "display");
        await page.GotoAsync("/account");
        await page.Locator("a.spark-account-link[href='/account/display']").ClickAsync();
        await Pw.Expect(page.Locator("[data-display-page]")).ToBeVisibleAsync(new() { Timeout = Timeout });

        var printed = page.Locator("[data-display-line-weights='printed'] input");
        var off = page.Locator("[data-display-line-weights='off'] input");
        await Pw.Expect(printed).ToBeCheckedAsync(new() { Timeout = Timeout });

        await off.CheckAsync();
        await Pw.Expect(page.Locator("[data-display-saved]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        var stored = await page.EvaluateAsync<string>("async () => (await (await fetch('/api/mercator/settings')).json()).lineWeightDisplay");
        stored.Should().Be("off");

        await page.ReloadAsync();
        await Pw.Expect(off).ToBeCheckedAsync(new() { Timeout = Timeout });
        await Pw.Expect(printed).Not.ToBeCheckedAsync(new() { Timeout = Timeout });
    }
}

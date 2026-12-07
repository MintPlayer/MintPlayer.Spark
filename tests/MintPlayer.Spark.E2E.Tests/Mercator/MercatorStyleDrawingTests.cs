using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Style drawings end to end (<c>docs/mercator_styles_symbols_PRD.md</c> D5, D23, D46, M3, M15): a symbol layer with two
/// hotspots is refused and with one is listed, and a new user sees the starter and copies it. Written without a run
/// (the agent that wrote it may not start the app); the first CI run is its first run.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorStyleDrawingTests : MercatorBrowserTest
{
    public MercatorStyleDrawingTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    /// <summary>A point of the canvas, offset from its centre by CSS pixels.</summary>
    private static async Task ClickCanvasAsync(IPage page, double dx, double dy)
    {
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        await page.Mouse.ClickAsync((float)(canvas.X + canvas.Width / 2 + dx), (float)(canvas.Y + canvas.Height / 2 + dy));
    }

    /// <summary>A hotspot at a point of the canvas: the command, a pick, and Enter, since Hotspot asks again until Enter.</summary>
    private static async Task HotspotAsync(IPage page, double dx, double dy)
    {
        await CommandAsync(page, "hotspot");
        await ClickCanvasAsync(page, dx, dy);
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync(new Regex("hotspot", RegexOptions.IgnoreCase));
        await CommandAsync(page, "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_symbol_with_two_hotspots_is_refused_and_with_one_it_is_listed()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "styles");
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "NewStyleDrawing");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);

        // The Styles panel opens with a style drawing; Add layer asks the kind, size and display (D5).
        await Pw.Expect(page.Locator("[data-styles-panel]")).ToBeVisibleAsync();
        await page.Locator("[data-style-add]").ClickAsync();
        await page.Locator("[data-style-layer-name]").FillAsync("Tree");
        await page.Locator("[data-style-layer-ok]").ClickAsync();
        var item = page.Locator("[data-style-item='Tree']");
        await Pw.Expect(item).ToBeVisibleAsync(new() { Timeout = Timeout });
        // No hotspot yet: not valid.
        await Pw.Expect(item).ToHaveAttributeAsync("data-style-state", "invalid");

        // The new item is the current layer: a circle drawn now is its drawing (a symbol that draws nothing is refused).
        await CommandAsync(page, "C");
        await ClickCanvasAsync(page, 0, 0);
        await ClickCanvasAsync(page, 15, 0);
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

        await HotspotAsync(page, 0, 0);
        await Pw.Expect(item).ToHaveAttributeAsync("data-style-state", "valid", new() { Timeout = Timeout });

        await HotspotAsync(page, 40, 40);
        await Pw.Expect(item).ToHaveAttributeAsync("data-style-state", "invalid", new() { Timeout = Timeout });
        await Pw.Expect(item.Locator("[data-style-reason]")).ToBeVisibleAsync();

        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(item).ToHaveAttributeAsync("data-style-state", "valid", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_new_user_sees_the_starter_and_copies_it()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "starter");
        // The route names the document (`d/Drawings%2F{key}`), as a row of My drawings opens it.
        await page.GotoAsync("/d/Drawings%2F00000000-0000-4000-8000-000000000d46");
        await WaitForViewerAsync(page);

        // Read-only (D46): the copy button, no add button.
        await Pw.Expect(page.Locator("[data-starter-notice]")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-style-add]")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-style-item]").First).ToBeVisibleAsync(new() { Timeout = Timeout });

        await page.Locator("[data-starter-copy]").ClickAsync();
        await page.WaitForURLAsync(url => url.Contains("/d/") && !url.Contains("00000000-0000-4000-8000-000000000d46"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-style-add]")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-style-item]").First).ToBeVisibleAsync(new() { Timeout = Timeout });
    }
}

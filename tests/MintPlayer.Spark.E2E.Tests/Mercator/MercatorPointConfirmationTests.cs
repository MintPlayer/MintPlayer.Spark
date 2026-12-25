using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Point confirmation (<c>docs/mercator_point_confirmation_PRD.md</c>, #937): with the status bar's switch on, a click on a free spot
/// asks for the point's coordinates, and <c>123 Enter 456 Enter</c> places it. line.dxf's lines run from (152000, 168000 + 10k) by
/// (10, 5), k = 0..2; (152003, 168007) is on none of them.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPointConfirmationTests : MercatorBrowserTest
{
    public MercatorPointConfirmationTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private async Task<(IPage Page, Func<double, double, (double X, double Y)> Screen)> OpenAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var box = (await canvas.BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        return (page, (x, y) => (box.X + box.Width / 2.0 + (x - 152005) / unitsPerPixel, box.Y + box.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
    }

    private static Task ClickAtAsync(IPage page, (double X, double Y) at) => page.Mouse.ClickAsync((float)at.X, (float)at.Y);

    private static ILocator Held(IPage page) => page.Locator("[data-viewer-panel='held']");

    private static ILocator Box(IPage page, string field) => page.Locator($"[data-viewer-panel-field='{field}']");

    [Fact]
    public async Task A_line_is_drawn_from_typed_coordinates_and_on_by_a_length()
    {
        var (page, screen) = await OpenAsync("point-confirmation");
        var toggle = page.Locator("[data-viewer-aid='coords']");
        var undo = page.Locator("[data-viewer-undo]");
        await Pw.Expect(toggle).ToHaveAttributeAsync("aria-pressed", "false");
        await toggle.ClickAsync();
        await Pw.Expect(toggle).ToHaveAttributeAsync("aria-pressed", "true");
        await RunAsync(page, "L");

        // SC1 and SC14: the keys follow the click at once, with no wait for the panel, and the first digit lands in X.
        await ClickAtAsync(page, screen(152003, 168007));
        await page.Keyboard.TypeAsync("152001");
        await page.Keyboard.PressAsync("Enter");
        await Pw.Expect(Box(page, "x")).ToHaveValueAsync("152001");
        await Pw.Expect(Box(page, "y")).ToBeFocusedAsync();
        await page.Keyboard.TypeAsync("168006");
        await page.Keyboard.PressAsync("Enter");
        await Pw.Expect(Held(page)).ToHaveCountAsync(0);

        // The end: X, Y, the height and the length, in the order of Tab. The length runs the line on in the same direction.
        await ClickAtAsync(page, screen(152003, 168007));
        await Pw.Expect(Box(page, "x")).ToBeFocusedAsync();
        await page.Keyboard.TypeAsync("152004");
        await page.Keyboard.PressAsync("Enter");
        await page.Keyboard.TypeAsync("168010");
        await page.Keyboard.PressAsync("Tab");
        await Pw.Expect(page.Locator("[data-viewer-dyn-height]")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Tab");
        await Pw.Expect(Box(page, "length")).ToBeFocusedAsync();
        await Pw.Expect(Box(page, "length")).ToHaveValueAsync("5.000");
        await page.Keyboard.TypeAsync("2.5");
        await Pw.Expect(Box(page, "x")).ToHaveValueAsync("152002.500");
        await Pw.Expect(Box(page, "y")).ToHaveValueAsync("168008.000");
        await page.Keyboard.PressAsync("Enter");
        await Pw.Expect(Held(page)).ToHaveCountAsync(0);
        await Pw.Expect(undo).ToBeEnabledAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task An_end_point_is_not_asked_for_a_far_point_comes_into_view_and_the_switch_off_places_at_once()
    {
        var (page, screen) = await OpenAsync("point-confirmation-view");
        var toggle = page.Locator("[data-viewer-aid='coords']");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await toggle.ClickAsync();
        await RunAsync(page, "L");

        // SC5: a line's end is taken at once.
        await ClickAtAsync(page, screen(152010, 168015));
        await Pw.Expect(prompt).ToContainTextAsync("Next point", new() { Timeout = Timeout });
        await Pw.Expect(Held(page)).ToHaveCountAsync(0);

        // SC10: the panel stays at the click while the point goes far away, and once placed the point is on the screen: a click in the
        // middle of the drawing holds a point beside it.
        var free = screen(152003, 168007);
        await ClickAtAsync(page, free);
        var before = (await Held(page).BoundingBoxAsync())!;
        await page.Keyboard.TypeAsync("170000");
        var after = (await Held(page).BoundingBoxAsync())!;
        after.X.Should().Be(before.X, "the panel stays at the click");
        await page.Keyboard.PressAsync("Enter");
        await page.Keyboard.TypeAsync("190000");
        await page.Keyboard.PressAsync("Enter");
        await Pw.Expect(Held(page)).ToHaveCountAsync(0);
        await ClickAtAsync(page, free);
        await Pw.Expect(Box(page, "x")).ToHaveValueAsync(new Regex(@"^(1699[89]\d|1700[01]\d)\."));
        await Pw.Expect(Box(page, "y")).ToHaveValueAsync(new Regex(@"^(1899[89]\d|1900[01]\d)\."));

        // SC7: Escape lets the point go, and the command still asks. SC6: with the switch off the next click places.
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(Held(page)).ToHaveCountAsync(0);
        await Pw.Expect(prompt).ToContainTextAsync("Next point");
        await toggle.ClickAsync();
        await ClickAtAsync(page, free);
        await Pw.Expect(Held(page)).ToHaveCountAsync(0);
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(toggle).ToHaveAttributeAsync("aria-pressed", "false");
    }
}

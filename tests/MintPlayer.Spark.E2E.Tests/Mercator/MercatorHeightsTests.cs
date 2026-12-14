using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The heights of what is drawn (<c>docs/mercator_leftovers_PRD.md</c> D28 to D30): a corner takes the height of the survey
/// point it is put on, asks which one where two lie above each other, takes a typed one on an empty place, and follows its
/// point when that is corrected. The points stand clear of line.dxf's lines, which run from (152000, 168000 + 10k) by (10, 5).
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorHeightsTests : MercatorBrowserTest
{
    public MercatorHeightsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private async Task<(IPage Page, Func<double, double, Position> At)> OpenAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await page.EvaluateAsync("(json) => localStorage.setItem('mercator.drafting', json)", """{"kinds":["endpoint","node","insertion"],"osnap":true}""");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await SavedAsync(page);
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var box = (await canvas.BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        return (page, (x, y) => new Position
        {
            X = (float)(box.Width / 2.0 + (x - 152005) / unitsPerPixel),
            Y = (float)(box.Height / 2.0 - (y - 168012.5) / unitsPerPixel),
        });
    }

    private static ILocator Height(IPage page, string name) => PropertiesField(page, name).Locator("input");

    [Fact]
    public async Task A_line_takes_the_heights_of_its_points_asks_where_two_lie_above_each_other_and_follows_a_corrected_point()
    {
        var (page, at) = await OpenAsync("heights");
        var canvas = page.Locator("[data-viewer-canvas]");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        var z = page.Locator("[data-viewer-dyn-height]");

        // Three survey points with their heights, the last two at one place.
        await RunAsync(page, "PO", "152002,168005,10", "152008,168009,20", "152008,168009,30", "");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await SavedAsync(page);

        // The first click is on the two above each other: the list asks which one is meant.
        await RunAsync(page, "LINE");
        await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        await canvas.ClickAsync(new() { Position = at(152008, 168009) });
        var heights = page.Locator("[data-height-choice]");
        await Pw.Expect(heights).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await heights.Filter(new() { HasText = "30" }).ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-height-choice]")).ToHaveCountAsync(0);

        // Over an empty place the Z box has the height of the corner before; over the first point, that point's.
        await canvas.HoverAsync(new() { Position = at(152005, 168017) });
        await Pw.Expect(z).ToHaveValueAsync("30.000", new() { Timeout = Timeout });
        await canvas.HoverAsync(new() { Position = at(152002, 168005) });
        await Pw.Expect(z).ToHaveValueAsync("10.000", new() { Timeout = Timeout });
        await canvas.ClickAsync(new() { Position = at(152002, 168005) });

        // A third corner on an empty place, at a height that is typed.
        await canvas.HoverAsync(new() { Position = at(152001, 168009) });
        await z.FillAsync("12.5");
        await canvas.ClickAsync(new() { Position = at(152001, 168009) });
        await RunAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await SavedAsync(page);

        await OpenPropertiesAsync(page, at(152005, 168007));
        await Pw.Expect(Height(page, "StartHeight")).ToHaveValueAsync("30", new() { Timeout = Timeout });
        await Pw.Expect(Height(page, "EndHeight")).ToHaveValueAsync("10");
        await Pw.Expect(PropertiesField(page, "Slope").Locator("input")).ToBeDisabledAsync();
        await ClosePropertiesAsync(page);
        await OpenPropertiesAsync(page, at(152001.5, 168007));
        await Pw.Expect(Height(page, "EndHeight")).ToHaveValueAsync("12.5", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);

        // The first point was measured wrong: corrected, it takes the ends of both lines along.
        await OpenPropertiesAsync(page, at(152002, 168005));
        var measured = Height(page, "PointHeight");
        await Pw.Expect(measured).ToHaveValueAsync("10", new() { Timeout = Timeout });
        await measured.FillAsync("11");
        await measured.PressAsync("Enter");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await SavedAsync(page);
        await ClosePropertiesAsync(page);
        await OpenPropertiesAsync(page, at(152005, 168007));
        await Pw.Expect(Height(page, "EndHeight")).ToHaveValueAsync("11", new() { Timeout = Timeout });
        await Pw.Expect(Height(page, "StartHeight")).ToHaveValueAsync("30");
    }

    /// <summary>D30, D36: a height typed in the list of corners makes a flat polyline a 3D one, under the same selection, and Undo makes it flat again.</summary>
    [Fact]
    public async Task A_height_typed_in_the_list_of_corners_goes_to_that_corner_alone_and_undo_takes_it_back()
    {
        var (page, at) = await OpenAsync("corners");
        var prompt = page.Locator("[data-viewer-command-prompt]");

        await RunAsync(page, "PLINE", "152001,168007", "152004,168008", "152007,168007.5", "");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await SavedAsync(page);

        await OpenPropertiesAsync(page, at(152002.5, 168007.5));
        ILocator Corner(int number) => page.Locator($"[data-corner='{number}'][data-corner-column='height']");
        var field = page.Locator("[data-corner-field]");
        await Pw.Expect(page.Locator("[data-corner-column='height']")).ToHaveCountAsync(3, new() { Timeout = Timeout });
        // Flat and without a height: one row for the whole shape, and nothing in the list.
        await Pw.Expect(PropertiesField(page, "Elevation")).ToHaveCountAsync(1);
        await Pw.Expect(Corner(2)).ToHaveTextAsync("");

        // What is no height is not taken; Enter takes one and goes on to the next corner.
        await Corner(2).ClickAsync();
        await Pw.Expect(field).ToHaveAttributeAsync("data-corner-field", "2");
        await Pw.Expect(field).ToBeFocusedAsync();
        await field.FillAsync("high");
        await field.PressAsync("Enter");
        await Pw.Expect(field).ToHaveAttributeAsync("aria-invalid", "true");
        await field.FillAsync("12.5");
        await field.PressAsync("Enter");
        await Pw.Expect(field).ToHaveAttributeAsync("data-corner-field", "3", new() { Timeout = Timeout });
        await Pw.Expect(Corner(2)).ToHaveTextAsync("12.5", new() { Timeout = Timeout });
        // The answer for the changed polyline leaves the open field alone.
        await Pw.Expect(field).ToBeFocusedAsync();
        await field.PressAsync("Escape");
        await Pw.Expect(field).ToHaveCountAsync(0);
        await Pw.Expect(Corner(1)).ToHaveTextAsync("");
        await Pw.Expect(Corner(3)).ToHaveTextAsync("");
        // It is a 3D polyline now, so no single height fits it.
        await Pw.Expect(PropertiesField(page, "Elevation")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await SavedAsync(page);

        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(Corner(2)).ToHaveTextAsync("", new() { Timeout = Timeout });
        await Pw.Expect(PropertiesField(page, "Elevation")).ToHaveCountAsync(1);
        await SavedAsync(page);
    }
}

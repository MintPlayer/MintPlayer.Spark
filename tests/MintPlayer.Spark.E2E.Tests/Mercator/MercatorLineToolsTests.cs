using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Pythagoras' four line tools of <c>docs/mercator_line_tools_PRD.md</c> end to end: Connect (SC1 to SC3, F8), Extend
/// (SC12, SC13, SC18), Remove slice (SC19) and Split (SC24, SC29). Each case types its points and checks the result with DI
/// between snapped end points and midpoints of what the tool left, which only land exactly where the geometry is.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorLineToolsTests : MercatorBrowserTest
{
    public MercatorLineToolsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>line.dxf open on a desktop, with the lease and its snaps; and where a world point shows on the canvas.</summary>
    private async Task<(IPage Page, Func<double, double, (float X, float Y)> Screen)> OpenAsync(string name, string device = "desktop")
    {
        var page = await SignedInPageAsync(Devices[device], name);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var box = (await canvas.BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        return (page, (x, y) => ((float)(box.X + box.Width / 2.0 + (x - 152005) / unitsPerPixel), (float)(box.Y + box.Height / 2.0 - (y - 168012.5) / unitsPerPixel)));
    }

    /// <summary>Types a line into the command line and presses Enter (the strip shows first, as a user would).</summary>
    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    /// <summary>A command run to its end: each line is typed once its prompt is up, and the prompt is back to idle after.</summary>
    private static async Task RunAsync(IPage page, string command, params string[] lines)
    {
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, command);
        foreach (var line in lines)
        {
            await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
            await CommandAsync(page, line);
        }
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
    }

    /// <summary>LINE from a point to another, as absolute points.</summary>
    private static Task LineAsync(IPage page, string from, string to) => RunAsync(page, "L", from, to, "");

    /// <summary>DI between two canvas points, each picked a few pixels off: the readout once it shows.</summary>
    private static async Task<ILocator> MeasureAsync(IPage page, (float X, float Y) from, (float X, float Y) to)
    {
        await CommandAsync(page, "DI");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        await page.Mouse.ClickAsync(from.X + 3, from.Y - 2);
        await page.Mouse.ClickAsync(to.X - 2, to.Y + 3);
        var readout = page.Locator("[data-viewer-readout] [data-readout='distance']");
        await Pw.Expect(readout).ToContainTextAsync(" m", new() { Timeout = Timeout });
        return readout;
    }

    /// <summary>DI between two snapped points reads <paramref name="expected"/>.</summary>
    private static async Task ExpectDistanceAsync(IPage page, (float X, float Y) from, (float X, float Y) to, string expected)
    {
        await Pw.Expect(await MeasureAsync(page, from, to)).ToContainTextAsync(expected, new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
        // The readout goes with DI, so the next measurement never reads this one's value.
        await Pw.Expect(page.Locator("[data-viewer-readout]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
    }

    [Fact]
    public async Task Connect_keeps_the_clicked_part_and_Both_brings_the_other_object()
    {
        var (page, screen) = await OpenAsync("line-connect");
        await LineAsync(page, "152019,168003", "152019,168013");
        await LineAsync(page, "152012,168005", "152015,168005");
        await LineAsync(page, "152012,168009", "152022,168009");
        await LineAsync(page, "152012,168017", "152015,168017");
        await LineAsync(page, "152019,168019", "152019,168022");

        // SC1: a line short of the wall runs on to it. SC2 (F8): a line past it, clicked past it, keeps the part clicked.
        // SC3 by the Both option (S3, as touch reaches it): both come to the corner. One command, repeated, then Enter.
        await RunAsync(page, "CONNECTTRIM",
            "152014,168005", "152019,168008",
            "152021,168009", "152019,168008",
            "152014,168017", "B", "152019,168021",
            "");

        await ExpectDistanceAsync(page, screen(152012, 168005), screen(152019, 168005), "7.000 m");
        await ExpectDistanceAsync(page, screen(152019, 168009), screen(152022, 168009), "3.000 m");
        await ExpectDistanceAsync(page, screen(152012, 168017), screen(152019, 168017), "7.000 m");
        await ExpectDistanceAsync(page, screen(152019, 168017), screen(152019, 168022), "5.000 m");

        // The run was one undo step per pick pair, and undo is there.
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task Extend_takes_a_typed_change_and_its_node_carries_a_linked_line()
    {
        var (page, screen) = await OpenAsync("line-extend");
        await LineAsync(page, "152012,168010", "152016,168010");

        // SC12, SC13: the line, its end, then a number typed at once is the change: 2.5 longer, then 1 shorter.
        await RunAsync(page, "LENGTHENLINE", "152014,168010", "152016,168010", "2.5", "152014,168010", "152018.5,168010", "-1", "");
        await ExpectDistanceAsync(page, screen(152012, 168010), screen(152017.5, 168010), "5.500 m");

        // SC18: a second line drawn from the first one's end, picked on it in linked mode, shares its node ...
        await CommandAsync(page, "L");
        var end = screen(152017.5, 168010);
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        await page.Mouse.ClickAsync(end.X + 3, end.Y - 2);
        await RunAsync(page, "152017.5,168014", "");

        // ... and Extend without a key moves the node: the second line's start goes along, so nothing ends at 152017.5 now.
        await RunAsync(page, "LENGTHENLINE", "152014,168010", "152017.5,168010", "1", "");
        await ExpectDistanceAsync(page, screen(152012, 168010), screen(152018.5, 168010), "6.500 m");
        await ExpectDistanceAsync(page, screen(152018.5, 168010), screen(152017.5, 168014), "4.123 m");
        var stale = await MeasureAsync(page, screen(152017.5, 168010), screen(152012, 168010));
        await Pw.Expect(stale).Not.ToContainTextAsync("5.500 m");
        await page.Keyboard.PressAsync("Escape");
    }

    [Fact]
    public async Task Remove_slice_cuts_out_the_stretch_between_two_crossings()
    {
        var (page, screen) = await OpenAsync("line-slice");
        await LineAsync(page, "152012,168010", "152022,168010");
        await LineAsync(page, "152015,168008", "152015,168012");
        await LineAsync(page, "152019,168008", "152019,168012");

        // SC19, SC29: REMOVESLICE by its name, the object, then the two crossings as places.
        await RunAsync(page, "REMOVESLICE", "152013,168010", "152015,168010", "152019,168010", "");

        // Two pieces are left, 3 m each: their midpoints snap, 7 m apart; the whole line's would be at 152017.
        await ExpectDistanceAsync(page, screen(152013.5, 168010), screen(152020.5, 168010), "7.000 m");
    }

    [Fact]
    public async Task Split_makes_two_pieces_at_a_crossing()
    {
        var (page, screen) = await OpenAsync("line-split");
        await LineAsync(page, "152012,168010", "152022,168010");
        await LineAsync(page, "152016,168008", "152016,168012");

        // SC24, SC29: SPLIT by its name, the object, then the crossing.
        await RunAsync(page, "SPLIT", "152013,168010", "152016,168010", "");

        // The pieces' midpoints, 152014 and 152019, are 5 m apart; the whole line's midpoint would be at 152017.
        await ExpectDistanceAsync(page, screen(152014, 168010), screen(152019, 168010), "5.000 m");
    }

    [Fact]
    public async Task On_a_phone_Connect_takes_Both_from_its_suggestion()
    {
        var (page, _) = await OpenAsync("line-phone", "phone");
        await LineAsync(page, "152012,168017", "152015,168017");
        await LineAsync(page, "152019,168019", "152019,168022");

        // SC30 (S3): a double tap cannot mean "both" on touch, so Connect's second prompt offers Both, tapped here.
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, "CONNECTTRIM");
        await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        await CommandAsync(page, "152014,168017");
        var both = page.Locator("[data-command-suggestion='B']");
        await Pw.Expect(both).ToBeVisibleAsync(new() { Timeout = Timeout });
        await both.TapAsync();
        await Pw.Expect(both).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await CommandAsync(page, "152019,168021");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).Not.ToContainTextAsync("do not meet");
    }
}

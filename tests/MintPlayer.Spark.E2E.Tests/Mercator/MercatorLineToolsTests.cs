using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Pythagoras' four line tools of <c>docs/mercator_line_tools_PRD.md</c> end to end: Connect (SC1 to SC3, F8), Extend
/// (SC12, SC13, SC18), Remove slice (SC19) and Split (SC24, SC29), and Both on a phone (SC30). Each case clicks its shapes,
/// types its points, and checks the result with DI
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
        // The points reach to 152012.5, which is where the tool windows begin on the usual desktop with Linux' wider font.
        if (device == "desktop") await page.SetViewportSizeAsync(Devices[device].Width + 160, Devices[device].Height);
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
        // DI is a measuring tool, not a command: no prompt, its readout card instead (§5.24).
        await CommandAsync(page, "DI");
        await Pw.Expect(page.Locator("[data-viewer-readout]")).ToBeVisibleAsync(new() { Timeout = Timeout });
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


    /// <summary>Waits for the running command's prompt to say <paramref name="text"/>.</summary>
    private static Task PromptAsync(IPage page, string text)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToContainTextAsync(text, new() { Timeout = Timeout });

    /// <summary>
    /// Clicks a shape at an object prompt once the prompt says <paramref name="prompt"/>: object prompts take a click, not a
    /// typed coordinate.
    /// </summary>
    private static async Task PickAsync(IPage page, string prompt, (float X, float Y) at)
    {
        await PromptAsync(page, prompt);
        await page.Mouse.ClickAsync(at.X, at.Y);
    }

    /// <summary>Types a point or an option once the prompt says <paramref name="prompt"/>.</summary>
    private static async Task TypeAtAsync(IPage page, string prompt, string text)
    {
        await PromptAsync(page, prompt);
        await CommandAsync(page, text);
    }

    /// <summary>Enter on an empty line ends a repeating command, back at the idle prompt.</summary>
    private static async Task EndAsync(IPage page)
    {
        await CommandAsync(page, "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
    }

    // The cases draw in the canvas's clear middle, right of line.dxf's three slanted lines (152000–152010) and left of
    // what docks beside the canvas, above the command line's panel; their shapes are clicked on, their points typed.
    private const string ConnectFirst = "Click the line to extend or trim";
    private const string ConnectSecond = "Click the other object";

    [Fact]
    public async Task Connect_keeps_the_clicked_part_and_Both_brings_the_other_object()
    {
        var (page, screen) = await OpenAsync("line-connect");
        await LineAsync(page, "152011.5,168006", "152011.5,168012");
        await LineAsync(page, "152007,168007", "152009,168007");
        await LineAsync(page, "152007,168009.5", "152012.5,168009.5");
        await LineAsync(page, "152006,168018", "152008,168018");
        await LineAsync(page, "152011.5,168019.5", "152011.5,168021.5");

        await CommandAsync(page, "CONNECTTRIM");
        // SC1: a line short of the wall runs on to it.
        await PickAsync(page, ConnectFirst, screen(152008, 168007));
        await PickAsync(page, ConnectSecond, screen(152011.5, 168010.5));
        // SC2 (F8): a line past the wall, clicked past it, keeps the part clicked.
        await PickAsync(page, ConnectFirst, screen(152012.2, 168009.5));
        await PickAsync(page, ConnectSecond, screen(152011.5, 168011));
        // SC3 by the Both option (S3, D30): both come to the corner, each keeping the part clicked.
        await PickAsync(page, ConnectFirst, screen(152007, 168018));
        await TypeAtAsync(page, ConnectSecond, "B");
        await PickAsync(page, ConnectSecond, screen(152011.5, 168021));
        await PromptAsync(page, ConnectFirst);
        await EndAsync(page);

        await ExpectDistanceAsync(page, screen(152007, 168007), screen(152011.5, 168007), "4.500 m");
        await ExpectDistanceAsync(page, screen(152011.5, 168009.5), screen(152012.5, 168009.5), "1.000 m");
        await ExpectDistanceAsync(page, screen(152006, 168018), screen(152011.5, 168018), "5.500 m");
        await ExpectDistanceAsync(page, screen(152011.5, 168018), screen(152011.5, 168021.5), "3.500 m");
    }

    [Fact]
    public async Task Extend_takes_a_typed_change_and_leaves_a_linked_line_where_it_is()
    {
        var (page, screen) = await OpenAsync("line-extend");
        const string line = "Click the line or arc to lengthen";
        const string end = "Click the end to move";
        const string to = "New end, or how much longer";
        await LineAsync(page, "152006,168008", "152009,168008");

        // SC12, SC13: the line, its end, then a number typed at once is the change: 2 longer, then half a metre shorter.
        await CommandAsync(page, "LENGTHENLINE");
        await PickAsync(page, line, screen(152007, 168008));
        await TypeAtAsync(page, end, "152009,168008");
        await TypeAtAsync(page, to, "2");
        await PickAsync(page, line, screen(152007, 168008));
        await TypeAtAsync(page, end, "152011,168008");
        await TypeAtAsync(page, to, "-0.5");
        await PromptAsync(page, line);
        await EndAsync(page);
        await ExpectDistanceAsync(page, screen(152006, 168008), screen(152010.5, 168008), "4.500 m");

        // SC18: a second line drawn from the first one's end, snapped to it in linked mode, shares its node ...
        await CommandAsync(page, "L");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        var shared = screen(152010.5, 168008);
        await page.Mouse.ClickAsync(shared.X + 3, shared.Y - 2);
        await RunAsync(page, "152010.5,168011", "");

        // ... and Extend leaves the second line where it is, as Pythagoras does: the first line's end gets a new point.
        await CommandAsync(page, "LENGTHENLINE");
        await PickAsync(page, line, screen(152007, 168008));
        await TypeAtAsync(page, end, "152010.5,168008");
        await TypeAtAsync(page, to, "1");
        await PromptAsync(page, line);
        await EndAsync(page);
        await ExpectDistanceAsync(page, screen(152006, 168008), screen(152011.5, 168008), "5.500 m");
        // The second line's midpoint snaps at 152010.5, 1.5 m from its end. Had its start gone along, it would be at 152011.
        await ExpectDistanceAsync(page, screen(152010.5, 168009.5), screen(152010.5, 168011), "1.500 m");
    }

    [Fact]
    public async Task Remove_slice_cuts_out_the_stretch_between_two_crossings()
    {
        var (page, screen) = await OpenAsync("line-slice");
        await LineAsync(page, "152006,168008", "152012.5,168008");
        await LineAsync(page, "152008,168006.5", "152008,168009.5");
        await LineAsync(page, "152011,168006.5", "152011,168009.5");

        // SC19, SC29: REMOVESLICE by its name, the object clicked, then the two crossings typed as places.
        await CommandAsync(page, "REMOVESLICE");
        await PickAsync(page, "Click the object to cut a stretch out of", screen(152007, 168008));
        await TypeAtAsync(page, "First place", "152008,168008");
        await TypeAtAsync(page, "Second place", "152011,168008");
        await PromptAsync(page, "Click the object to cut a stretch out of");
        await EndAsync(page);

        // Two pieces are left: their midpoints (152007 and 152011.75) snap, 4.75 m apart; the whole line's is at 152009.25.
        await ExpectDistanceAsync(page, screen(152007, 168008), screen(152011.75, 168008), "4.750 m");
    }

    [Fact]
    public async Task Split_makes_two_pieces_at_a_crossing()
    {
        var (page, screen) = await OpenAsync("line-split");
        await LineAsync(page, "152006,168008", "152012.5,168008");
        await LineAsync(page, "152009,168006.5", "152009,168009.5");

        // SC24, SC29: SPLIT by its name, the object clicked, then the crossing typed.
        await CommandAsync(page, "SPLIT");
        await PickAsync(page, "Click the object to split", screen(152007, 168008));
        await TypeAtAsync(page, "Where to split", "152009,168008");
        await PromptAsync(page, "Click the object to split");
        await EndAsync(page);

        // The pieces' midpoints, 152007.5 and 152010.75, are 3.25 m apart; the whole line's is at 152009.25.
        await ExpectDistanceAsync(page, screen(152007.5, 168008), screen(152010.75, 168008), "3.250 m");
    }

    [Fact]
    public async Task On_a_phone_Connect_takes_Both_from_its_suggestion()
    {
        // The phone's view is narrow: the two lines sit in its middle, between line.dxf's second and third lines.
        var (page, screen) = await OpenAsync("line-phone", "phone");
        await LineAsync(page, "152002,168017", "152005,168017");
        await LineAsync(page, "152008,168018.5", "152008,168020");

        // SC30 (S3): a double tap cannot mean "both" on touch, so Connect's second prompt offers Both, tapped here.
        await CommandAsync(page, "CONNECTTRIM");
        await PickAsync(page, ConnectFirst, screen(152004, 168017));
        await PromptAsync(page, ConnectSecond);
        var both = page.Locator("[data-command-suggestion='B']");
        await Pw.Expect(both).ToBeVisibleAsync(new() { Timeout = Timeout });
        await both.TapAsync();
        await Pw.Expect(both).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await PickAsync(page, ConnectSecond, screen(152008, 168019.5));
        await PromptAsync(page, ConnectFirst);
        await EndAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).Not.ToContainTextAsync("do not meet");
    }
}

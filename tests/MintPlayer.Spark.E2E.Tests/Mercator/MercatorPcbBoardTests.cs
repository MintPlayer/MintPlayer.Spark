using System.Diagnostics;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Xunit.Abstractions;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The board end to end (<c>docs/mercator_pcb_PRD.md</c> §5.6 B11): a part placed on a sheet waits in the tray and PLACEBOARD puts
/// its footprint on the board; a route from a pad and the board's edge drawn too near its end, which DRC finds in the Checks
/// window; Ctrl+Z, which takes the route back whole, and ROUTE, which then refuses to go there; a pour, which the page fills; and the grid and unit the Board window sets. The PCB
/// program unit is the administrators' until P4 (D25), so the user is one. It writes how long the route's DRC took to the output.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbBoardTests : MercatorBrowserTest
{
    private const string Administrators = "Administrator";
    private const string Component = "E2E board resistor";
    private readonly ITestOutputHelper output;

    public MercatorPcbBoardTests(MercatorE2ECollectionFixture fixture, ITestOutputHelper output) : base(fixture) => this.output = output;

    /// <summary>The prompt is back to idle: the command ended.</summary>
    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    /// <summary>The prompt asks something: the command waits for an answer.</summary>
    private static Task AskingAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static ILocator LayoutTab(IPage page, string name)
        => page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });

    private static ILocator CommandLines(IPage page) => page.Locator("[data-viewer-command-lines]");

    /// <summary>Each line typed once the prompt asks for it, then the command is idle again.</summary>
    private static async Task AnswerAsync(IPage page, params string[] lines)
    {
        foreach (var line in lines)
        {
            await AskingAsync(page);
            await CommandAsync(page, line);
        }
        await IdleAsync(page);
    }

    [Fact]
    public async Task A_part_placed_from_the_tray_routed_poured_and_checked_on_the_board()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-board", Administrators)).Page;

        // A chip resistor of the user's own, from the wizard: an 0603 footprint, its pads about 0.8 mm each side of its centre.
        await page.GotoAsync("/query/my-components");
        await ClickInActionBarAsync(page, "[data-pcb-new-open]");
        await Pw.Expect(page.Locator("[data-pcb-new]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-new-name]").FillAsync(Component);
        var create = page.Locator("[data-pcb-new-create]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        await create.ClickAsync();
        await page.WaitForURLAsync(new Regex("/po/pcbcomponent/", RegexOptions.IgnoreCase), new() { Timeout = Timeout });

        // A design with the part on its sheet.
        await page.GotoAsync("/query/my-pcb-designs");
        await RunActionAsync(page, "NewPcbDesign");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await LayoutTab(page, "Sheet 1").ClickAsync();
        await WaitForViewerAsync(page);
        await PlacePartAsync(page, Component);
        await AnswerAsync(page, "100,100", "");
        await SavedAsync(page);

        // B2: the part waits in the tray; PLACEBOARD puts its footprint on the board at a point of the 50 mil grid.
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "PLACEBOARD");
        await AnswerAsync(page, "20.32,20.32");
        await SavedAsync(page);

        // B5: a route from the left pad, to where the board's edge comes later.
        await CommandAsync(page, "ROUTE");
        // Enter ends the route, and asks where the next one starts; Enter again ends ROUTE.
        await AnswerAsync(page, "19.5,20.32", "0.2,20.32", "", "");
        await SavedAsync(page);

        // B1: the board's edge, a rectangle.
        await CommandAsync(page, "OUTLINE");
        await AnswerAsync(page, "0,0", "40,30");
        await SavedAsync(page);

        // B7: DRC finds the track too near the edge, in the Checks window.
        var clock = Stopwatch.StartNew();
        await CommandAsync(page, "DRC");
        var edge = page.Locator("[data-pcb-marker='copperToEdge']");
        await Pw.Expect(edge.First).ToBeVisibleAsync(new() { Timeout = Timeout });
        output.WriteLine($"DRC with the route shown in {clock.ElapsedMilliseconds} ms");
        await Pw.Expect(edge.First.Locator("[data-pcb-marker-text]")).ToContainTextAsync("from the board's edge");

        // The edge and the route were one command each: two Undos take them back whole.
        for (var undone = 0; undone < 2; undone++)
        {
            await page.Locator("[data-viewer-undo]").ClickAsync();
            await Pw.Expect(page.Locator("[data-viewer-redo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
            await SavedAsync(page);
        }

        // With the edge there first, ROUTE keeps off it and says so (docs/mercator_pcb_quality_PRD.md Q-D6).
        await CommandAsync(page, "OUTLINE");
        await AnswerAsync(page, "0,0", "40,30");
        await SavedAsync(page);
        await CommandAsync(page, "ROUTE");
        await AskingAsync(page);
        await CommandAsync(page, "19.5,20.32");
        await CommandAsync(page, "0.2,20.32");
        await Pw.Expect(CommandLines(page)).ToContainTextAsync("Too close to the edge of the board.", new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await IdleAsync(page);
        await CommandAsync(page, "DRC");
        await Pw.Expect(edge).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // B6: a pour from its form, on the default net and the bottom layer; the page draws its fill.
        await CommandAsync(page, "ZONE");
        var zone = page.Locator("[data-pcb-zone]");
        await Pw.Expect(zone).ToBeVisibleAsync(new() { Timeout = Timeout });
        var apply = page.Locator("[data-pcb-zone-apply]");
        await Pw.Expect(apply).ToBeEnabledAsync(new() { Timeout = Timeout });
        await apply.ClickAsync();
        await Pw.Expect(zone).ToBeHiddenAsync(new() { Timeout = Timeout });
        await AnswerAsync(page, "2,2", "38,28");
        await SavedAsync(page);
        await Pw.Expect(page.Locator("[data-pcb-overlay]").First).ToHaveAttributeAsync("data-pcb-fill-polygons", new Regex("^[1-9]"), new() { Timeout = Timeout });

        // B9: the Board window sets the grid and the unit; the status bar shows the design's unit.
        await Pw.Expect(page.Locator("[data-viewer-length-unit='pcb']")).ToHaveTextAsync(new Regex("^\\s*mm\\s*$"));
        // FREEZE opens the Board window; its Unfreeze lets the board follow again.
        await CommandAsync(page, "FREEZE");
        await Pw.Expect(page.Locator("[data-pcb-board-frozen]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-board-grid]")).ToBeVisibleAsync();
        await page.Locator("[data-pcb-board-unfreeze]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-board-live]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await SelectAsync(page, page.Locator("[data-pcb-board-unit]"), "mil");
        await Pw.Expect(page.Locator("[data-viewer-length-unit='pcb']")).ToHaveTextAsync(new Regex("^\\s*mil\\s*$"), new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    /// <summary>
    /// The production demo's PCBUPDATE (followups PRD #878, D1–D3): a library component changed after its parts were on the board,
    /// and the update took them. The redefined block used to be decoded without its entities, so every gate lost its pins: the
    /// netlist came out empty, the tray waited for every part again, and the board's copper kept stale nets. After the update the
    /// gates keep their pins (ERC still finds both parts' pins), nothing waits, and DRC finds no short.
    /// </summary>
    [Fact]
    public async Task An_update_from_the_library_keeps_the_board()
    {
        const string updated = "E2E update resistor";
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-update", Administrators)).Page;

        await page.GotoAsync("/query/my-components");
        await ClickInActionBarAsync(page, "[data-pcb-new-open]");
        await Pw.Expect(page.Locator("[data-pcb-new]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-new-name]").FillAsync(updated);
        var create = page.Locator("[data-pcb-new-create]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        await create.ClickAsync();
        await page.WaitForURLAsync(new Regex("/po/pcbcomponent/", RegexOptions.IgnoreCase), new() { Timeout = Timeout });
        // The page's URL ends in the name's slug (/po/pcbcomponent/{id}/e2e-update-resistor); the edit route is /po/{type}/{id}/edit.
        var component = Regex.Match(new Uri(page.Url).AbsolutePath, "^/po/pcbcomponent/[^/]+", RegexOptions.IgnoreCase).Value;

        // Two parts of it on Sheet 1, and both on the board.
        await page.GotoAsync("/query/my-pcb-designs");
        await RunActionAsync(page, "NewPcbDesign");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        var design = new Uri(page.Url).PathAndQuery;
        await WaitForViewerAsync(page);
        await LayoutTab(page, "Sheet 1").ClickAsync();
        await WaitForViewerAsync(page);
        foreach (var at in new[] { "100,100", "150,100" })
        {
            await PlacePartAsync(page, updated);
            await AnswerAsync(page, at, "");
            await SavedAsync(page);
        }
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        // PLACEBOARD goes on with the next part that waits (command UI PRD D45).
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, "PLACEBOARD");
        await Pw.Expect(prompt).ToContainTextAsync("1 more waiting", new() { Timeout = Timeout });
        await CommandAsync(page, "20.32,20.32");
        await Pw.Expect(prompt).ToContainTextAsync("the last one waiting", new() { Timeout = Timeout });
        await CommandAsync(page, "30.48,20.32");
        await IdleAsync(page);
        await SavedAsync(page);

        // The library's component changes: its description, which makes it newer than the design's copy.
        await page.GotoAsync($"{component}/edit");
        var description = page.Locator("spark-po-form [data-spark-attribute='Description']").Locator("input, textarea").First;
        await Pw.Expect(description).ToBeVisibleAsync(new() { Timeout = Timeout });
        await description.FillAsync("A resistor, changed after its parts were placed");
        await page.Locator("spark-po-form button[type='submit']", new() { HasTextString = "Save" }).ClickAsync();
        await page.WaitForURLAsync(url => !url.Contains("/edit", StringComparison.Ordinal), new() { Timeout = Timeout });

        // PCBUPDATE takes the newer version.
        await page.GotoAsync(design);
        await WaitForViewerAsync(page);
        // The design was left on its board, so it opens there, not on its schematic (command UI PRD D4).
        await Pw.Expect(LayoutTab(page, "PCB layout")).ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        await CommandAsync(page, "PCBUPDATE");
        var row = page.Locator($"[data-pcb-library-row='{updated}']");
        await Pw.Expect(row).ToContainTextAsync("Newer in the library", new() { Timeout = Timeout });
        var apply = page.Locator("[data-pcb-library-apply]");
        await Pw.Expect(apply).ToBeEnabledAsync(new() { Timeout = Timeout });
        await apply.ClickAsync();
        await Pw.Expect(row).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await IdleAsync(page);
        await SavedAsync(page);

        // Nothing waits for the board again, and the gates kept their pins: ERC finds the two parts' four pins, alone in their nets.
        await CommandAsync(page, "PLACEBOARD");
        await Pw.Expect(CommandLines(page)).ToContainTextAsync("Every part is on the board.", new() { Timeout = Timeout });
        await IdleAsync(page);
        await CommandAsync(page, "ERC");
        await Pw.Expect(page.Locator("[data-pcb-marker='unconnectedPin']")).ToHaveCountAsync(4, new() { Timeout = Timeout });
        await CommandAsync(page, "DRC");
        await Pw.Expect(page.Locator("[data-pcb-marker='short']")).ToHaveCountAsync(0, new() { Timeout = Timeout });
    }

    /// <summary>Chooses an option of a bs-select by its text.</summary>
    private static async Task SelectAsync(IPage page, ILocator select, string text)
    {
        var native = select.Locator("select");
        await native.SelectOptionAsync(new SelectOptionValue { Label = text });
    }
}

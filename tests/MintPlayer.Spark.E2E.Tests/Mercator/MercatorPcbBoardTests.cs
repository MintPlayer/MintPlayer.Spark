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
/// its footprint on the board; the board's edge; a route from a pad that ends too near the edge, which DRC finds in the Checks
/// window and which one Ctrl+Z takes back whole; a pour, which the page fills; and the grid and unit the Board window sets. The PCB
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
        await CommandAsync(page, "PLACE");
        var place = page.Locator("[data-pcb-place]");
        await Pw.Expect(place).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-place-search]").FillAsync(Component);
        await page.Locator($"[data-pcb-place-row='{Component}'] [data-pcb-place-choose]").ClickAsync();
        await Pw.Expect(place).ToBeHiddenAsync(new() { Timeout = Timeout });
        await AnswerAsync(page, "100,100", "");
        await SavedAsync(page);

        // B2: the part waits in the tray; PLACEBOARD puts its footprint on the board at a point of the 50 mil grid.
        await LayoutTab(page, "Model").ClickAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "PLACEBOARD");
        await AnswerAsync(page, "20.32,20.32");
        await SavedAsync(page);

        // B1: the board's edge, a rectangle.
        await CommandAsync(page, "OUTLINE");
        await AnswerAsync(page, "0,0", "40,30");
        await SavedAsync(page);

        // B5: a route from the left pad to a point 0.2 mm from the edge, which the router allows (the edge is DRC's, not the router's).
        await CommandAsync(page, "ROUTE");
        // Enter ends the route, and asks where the next one starts; Enter again ends ROUTE.
        await AnswerAsync(page, "19.5,20.32", "0.2,20.32", "", "");
        await SavedAsync(page);

        // B7: DRC finds the track too near the edge, in the Checks window.
        var clock = Stopwatch.StartNew();
        await CommandAsync(page, "DRC");
        var edge = page.Locator("[data-pcb-marker='copperToEdge']");
        await Pw.Expect(edge.First).ToBeVisibleAsync(new() { Timeout = Timeout });
        output.WriteLine($"DRC with the route shown in {clock.ElapsedMilliseconds} ms");
        await Pw.Expect(edge.First.Locator("[data-pcb-marker-text]")).ToContainTextAsync("from the board's edge");

        // The route was one command: one Undo takes it back whole, and DRC finds nothing at the edge.
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-redo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await SavedAsync(page);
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

    /// <summary>Chooses an option of a bs-select by its text.</summary>
    private static async Task SelectAsync(IPage page, ILocator select, string text)
    {
        var native = select.Locator("select");
        await native.SelectOptionAsync(new SelectOptionValue { Label = text });
    }
}

using System.Diagnostics;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Xunit.Abstractions;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The schematic end to end (<c>docs/mercator_pcb_PRD.md</c> §5.5 C10): a component of the user's library placed on a design's
/// sheet, a wire, ANNOTATE, the electrical rules check in the Checks window with an exclusion, the red ends of a wire that touches
/// nothing, and the library dialog. The PCB program unit is the administrators' until P4 (D25), so the user is one. It also measures
/// how long a sheet's tab takes to show and to hide again (S2's check on a real sheet), and writes it to the test's output.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbSchematicTests : MercatorBrowserTest
{
    private const string Administrators = "Administrator";
    private const string Component = "E2E schematic resistor";
    private readonly ITestOutputHelper output;

    public MercatorPcbSchematicTests(MercatorE2ECollectionFixture fixture, ITestOutputHelper output) : base(fixture) => this.output = output;

    /// <summary>The prompt is back to idle: the command ended.</summary>
    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    /// <summary>The prompt asks something: the command waits for an answer.</summary>
    private static Task AskingAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static ILocator LayoutTab(IPage page, string name)
        => page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });

    private static ILocator CommandLines(IPage page) => page.Locator("[data-viewer-command-lines]");

    [Fact]
    public async Task A_component_placed_wired_annotated_and_checked_on_a_sheet()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-schematic", Administrators)).Page;

        // A resistor in the user's library, from the wizard: a symbol and a footprint of its own (L7).
        await page.GotoAsync("/query/my-components");
        await ClickInActionBarAsync(page, "[data-pcb-new-open]");
        await Pw.Expect(page.Locator("[data-pcb-new]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-new-name]").FillAsync(Component);
        var create = page.Locator("[data-pcb-new-create]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        await create.ClickAsync();
        await page.WaitForURLAsync(new Regex("/po/pcbcomponent/", RegexOptions.IgnoreCase), new() { Timeout = Timeout });

        // A new design opens on its own template: the board, and Sheet 1 with its frame (C2).
        await page.GotoAsync("/query/my-pcb-designs");
        await RunActionAsync(page, "NewPcbDesign");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        var sheet = LayoutTab(page, "Sheet 1");
        await Pw.Expect(sheet).ToHaveCountAsync(1, new() { Timeout = Timeout });

        // It opens on its schematic (command UI PRD D1). The board is one click away, and says that it has no outline yet (D7).
        var model = LayoutTab(page, "PCB layout");
        await Pw.Expect(sheet).ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        var hint = page.Locator("[data-pcb-outline-hint]");
        await Pw.Expect(hint).ToHaveCountAsync(0);
        await model.ClickAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(hint).ToHaveAttributeAsync("data-pcb-outline-hint", "empty", new() { Timeout = Timeout });

        // The owner's report (2026-12-17): on the board, the second part placed took the first away. PLACE there places the component's
        // footprint (D26): two of them, each its own part, numbered at once, kept by the board's sync while they wait for their symbols.
        await PlacePartAsync(page, Component);
        await Pw.Expect(page.Locator("[data-pcb-place-board]")).ToBeVisibleAsync();
        await CommandAsync(page, "100,100");
        await AskingAsync(page);
        await CommandAsync(page, "120,100");
        await AskingAsync(page);
        await CommandAsync(page, "");
        await IdleAsync(page);
        await SavedAsync(page);
        // The parts stand on the board, so the hint moved out of their way.
        await Pw.Expect(hint).ToHaveAttributeAsync("data-pcb-outline-hint", "parts", new() { Timeout = Timeout });
        // The schematic's other tools go to its sheet (command UI PRD D6).
        await CommandAsync(page, "WIRE");
        await Pw.Expect(sheet).ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        await AskingAsync(page);
        await page.Keyboard.PressAsync("Escape");
        await IdleAsync(page);

        // S2 on a real sheet: the sheet's tab shown, the board's again, and the sheet once more, each timed to its tab being active.
        var active = page.Locator("[data-viewer-layouts] button.active");
        foreach (var (tab, name) in new[] { (model, "PCB layout"), (sheet, "Sheet 1"), (model, "PCB layout"), (sheet, "Sheet 1") })
        {
            var clock = Stopwatch.StartNew();
            await tab.ClickAsync();
            await Pw.Expect(active).ToHaveTextAsync(new Regex($"^\\s*{Regex.Escape(name)}\\s*$"), new() { Timeout = Timeout });
            await WaitForViewerAsync(page);
            output.WriteLine($"S2: {name} shown in {clock.ElapsedMilliseconds} ms");
        }

        // PLACE: the component from the Parts window, then its one gate at a point; Enter ends (C3). On the sheet the window lists the two
        // parts on the board first, waiting for their symbols (D26), while nothing is searched for.
        await CommandAsync(page, "PLACE");
        var search = page.Locator("[data-pcb-place-search]");
        await search.FillAsync("", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-place-board]")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-pcb-place-waiting-row]")).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-place-waiting-row='R1']")).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-pcb-place-waiting-row='R2']")).ToHaveCountAsync(1);
        await TakePartAsync(page, Component);
        await CommandAsync(page, "100,100");
        await AskingAsync(page);
        await CommandAsync(page, "");
        await IdleAsync(page);

        // A wire far from it: both its ends touch nothing, and the overlay draws them red (C4, C9).
        await CommandAsync(page, "WIRE");
        await AskingAsync(page);
        await CommandAsync(page, "10.16,10.16");
        await AskingAsync(page);
        await CommandAsync(page, "30.48,10.16");
        await AskingAsync(page);
        await CommandAsync(page, "");
        await IdleAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-dangling]")).ToHaveCountAsync(2, new() { Timeout = Timeout });

        // PLACE numbered the part (command UI PRD D51): R3, beside the two that wait. ANNOTATE (C6) has none left to number.
        await CommandAsync(page, "ANNOTATE");
        await AskingAsync(page);
        await CommandAsync(page, "");
        await Pw.Expect(CommandLines(page)).ToContainTextAsync("Every part is numbered already.", new() { Timeout = Timeout });
        await IdleAsync(page);
        await SavedAsync(page);

        // ERC: the resistor's two pins alone in their nets, and the wire's two loose ends, in the Checks window (C7).
        await CommandAsync(page, "ERC");
        await Pw.Expect(CommandLines(page)).ToContainTextAsync("Electrical check: 2 errors, 2 warnings (see Checks).", new() { Timeout = Timeout });
        var pins = page.Locator("[data-pcb-marker='unconnectedPin']");
        await Pw.Expect(pins).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await Pw.Expect(pins.First.Locator("[data-pcb-marker-text]")).ToContainTextAsync("Pin R3-");
        var ends = page.Locator("[data-pcb-marker='danglingWire']");
        await Pw.Expect(ends).ToHaveCountAsync(2);

        // An exclusion with its reason: the design keeps it, and the list leaves the marker out.
        await ends.First.Locator("[data-pcb-marker-exclude]").ClickAsync();
        await page.Locator("[data-pcb-marker-reason-input]").FillAsync("Test point");
        await page.Locator("[data-pcb-marker-exclude-ok]").ClickAsync();
        await Pw.Expect(ends).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);

        // The library dialog: the copy is the library's version, so there is nothing to update (C9).
        await CommandAsync(page, "PCBUPDATE");
        var row = page.Locator($"[data-pcb-library-row='{Component}']");
        await Pw.Expect(row).ToContainTextAsync("The same as the library", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-library-apply]")).ToBeDisabledAsync();
        await page.Locator("[data-pcb-library-cancel]").ClickAsync();
        await Pw.Expect(row).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // D26: R1's symbol placed from the list, as R1; it waits no more, and R2 still does.
        await CommandAsync(page, "PLACE");
        await search.FillAsync("", new() { Timeout = Timeout });
        await page.Locator("[data-pcb-place-waiting-row='R1'] [data-pcb-place-waiting-choose]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToContainTextAsync("Place the gate", new() { Timeout = Timeout });
        await CommandAsync(page, "150,100");
        await IdleAsync(page);
        await SavedAsync(page);
        await Pw.Expect(page.Locator("[data-pcb-place-waiting-row]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-place-waiting-row='R2']")).ToHaveCountAsync(1);
        // PLACE is given up with Escape in its search.
        await CommandAsync(page, "PLACE");
        await AskingAsync(page);
        await search.PressAsync("Escape");
        await IdleAsync(page);

        await ModelOfTheMakerAsync(page);
    }

    /// <summary>
    /// The simulation model of the two resistors on the sheet (<c>docs/mercator_simulation_PRD.md</c> D16, D20): what Mercator proposes, a
    /// text that is refused, a maker's text with its pins, and the way to the library with "Save to library".
    /// </summary>
    private static async Task ModelOfTheMakerAsync(IPage page)
    {
        var form = page.Locator("[data-pcb-simulation]");
        var text = form.Locator("[data-pcb-simulation-text]");
        var apply = page.Locator("[data-pcb-simulation-apply]");
        async Task OpenAsync()
        {
            await CommandAsync(page, "SIMULATIONMODEL");
            await AskingAsync(page);
            await CommandAsync(page, "ALL");
            await CommandAsync(page, "");
            await Pw.Expect(form.Locator("[data-pcb-simulation-parts]")).ToContainTextAsync("R3", new() { Timeout = Timeout });
        }

        await OpenAsync();
        await Pw.Expect(form.Locator("[data-pcb-simulation-proposed]")).ToContainTextAsync("By its value");
        await form.Locator("[data-pcb-simulation-pick] select").SelectOptionAsync(new SelectOptionValue { Label = "The maker's SPICE model" });
        await Pw.Expect(apply).ToBeDisabledAsync();
        await text.FillAsync(".model RX nmos(level=54)");
        await Pw.Expect(form.Locator("[data-pcb-simulation-refused]")).ToContainTextAsync("nmos level 54", new() { Timeout = Timeout });
        await Pw.Expect(apply).ToBeDisabledAsync();
        await text.FillAsync(".subckt HOT a b\nr1 a b 4k7\n.ends");
        await Pw.Expect(form.Locator("[data-pcb-simulation-refused]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await Pw.Expect(form.Locator("[data-pcb-simulation-node='0:a'] select")).ToHaveValueAsync(new Regex("1$"), new() { Timeout = Timeout });
        await Pw.Expect(form.Locator("[data-pcb-simulation-open]")).ToHaveCountAsync(0);
        await apply.ClickAsync();
        await IdleAsync(page);
        await SavedAsync(page);

        // It is the component's now, so the library can have it too.
        await CommandAsync(page, "PCBSAVELIB");
        var save = page.Locator("[data-pcb-library-apply]");
        await Pw.Expect(save).ToBeEnabledAsync(new() { Timeout = Timeout });
        await save.ClickAsync();
        await Pw.Expect(page.Locator($"[data-pcb-library-row='{Component}']")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await IdleAsync(page);

        // The window opens on what was chosen.
        await OpenAsync();
        await Pw.Expect(text).ToHaveValueAsync(new Regex("HOT a b"), new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await IdleAsync(page);
    }
}

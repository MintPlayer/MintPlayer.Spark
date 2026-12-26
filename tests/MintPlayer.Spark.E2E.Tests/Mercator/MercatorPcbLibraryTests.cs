using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The PCB library end to end (<c>docs/mercator_pcb_PRD.md</c> §5.4 L10): the symbol and footprint editors (L6), "New
/// component" and its "Pins and pads" panel (L7), and the parts page's own parts (L8). The PCB program unit is the
/// administrators' until P4 (D25), so each user is one. The built-in packs are built at the image's build and are not in a
/// checkout, so the parts page is driven through the user's own parts alone.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbLibraryTests : MercatorBrowserTest
{
    private const string Administrators = "Administrator";

    public MercatorPcbLibraryTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private async Task<IPage> PcbPageAsync(string name) => (await SignInNewUserAsync(Devices["desktop"], name, Administrators)).Page;

    /// <summary>A new part from its list's action: its editor opens on the part's template.</summary>
    private async Task NewPartAsync(IPage page, string list, string action)
    {
        await page.GotoAsync($"/query/{list}");
        await RunActionAsync(page, action);
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
    }

    /// <summary>The prompt is back to idle: the command ended.</summary>
    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    /// <summary>The prompt asks something: the command waits for a point.</summary>
    private static Task AskingAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });

    [Fact]
    public async Task A_symbol_gets_its_pins_from_the_pin_tool_on_the_50_mil_grid()
    {
        var page = await PcbPageAsync("pcb-symbol");
        await NewPartAsync(page, "my-symbols", "NewPcbSymbol");

        // PIN asks the pin's members, then places one at each point typed, in mm, numbering on, until Enter (L6).
        await CommandAsync(page, "PIN");
        var dialog = page.Locator("[data-pcb-pin]");
        await Pw.Expect(dialog).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-pin-name]").FillAsync("IN");
        await page.Locator("[data-pcb-pin-apply]").ClickAsync();
        await Pw.Expect(dialog).ToBeHiddenAsync();
        await AskingAsync(page);
        await CommandAsync(page, "0,0");
        await AskingAsync(page);
        await CommandAsync(page, "0,-2.54");
        await AskingAsync(page);
        await CommandAsync(page, "");
        await IdleAsync(page);
        await SavedAsync(page);

        // Each pin's free end, 2.54 mm to the left of where it meets the body, is on the grid.
        await Tool(page, "pcbPinsOnGrid").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("All 2 pins end on the 50 mil grid.", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_footprint_gets_its_pads_from_the_pad_tool_and_keeps_them()
    {
        var page = await PcbPageAsync("pcb-footprint");
        await NewPartAsync(page, "my-footprints", "NewPcbFootprint");
        var before = await EntityCountAsync(page, "PcbFootprint");

        await CommandAsync(page, "PAD");
        var dialog = page.Locator("[data-pcb-pad]");
        await Pw.Expect(dialog).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-pad-size-x]").FillAsync("0.9");
        await page.Locator("[data-pcb-pad-apply]").ClickAsync();
        await Pw.Expect(dialog).ToBeHiddenAsync();
        await AskingAsync(page);
        await CommandAsync(page, "-0.8,0");
        await AskingAsync(page);
        await CommandAsync(page, "0.8,0");
        await AskingAsync(page);
        await CommandAsync(page, "");
        await IdleAsync(page);
        await SavedAsync(page);

        (await EntityCountAsync(page, "PcbFootprint")).Should().Be(before + 2, "the two pads are saved with the footprint");
    }

    [Fact]
    public async Task New_component_makes_its_parts_and_the_panel_maps_its_pins_to_pads()
    {
        var page = await PcbPageAsync("pcb-component");
        await page.GotoAsync("/query/my-components");

        // The wizard's first family, a 0603 chip resistor, and its pin table, 1 and 2 (L7).
        await ClickInActionBarAsync(page, "[data-pcb-new-open]");
        await Pw.Expect(page.Locator("[data-pcb-new]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-new-name]").FillAsync("E2E resistor");
        var create = page.Locator("[data-pcb-new-create]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        await create.ClickAsync();
        await page.WaitForURLAsync(new Regex("/po/pcbcomponent/", RegexOptions.IgnoreCase), new() { Timeout = Timeout });

        // The component's page: the map by number is complete.
        var complete = page.Locator("[data-pcb-pins-complete]");
        await Pw.Expect(complete).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-pins-row]")).ToHaveCountAsync(2);
        await Pw.Expect(complete).ToHaveTextAsync("Every pin has a pad, and every pad a pin.");

        // Both pins on pad 1 leave pad 2 without a pin; Undo changes puts the map back.
        await SetPadAsync(page, "2", "1");
        await Pw.Expect(page.Locator("[data-pcb-pins-unused]")).ToContainTextAsync("2");
        await page.Locator("[data-pcb-pins-revert]").ClickAsync();
        await Pw.Expect(complete).ToBeVisibleAsync();

        // A swap is complete too, and it is saved: the page read again shows it.
        await SetPadAsync(page, "1", "2");
        await SetPadAsync(page, "2", "1");
        await Pw.Expect(complete).ToBeVisibleAsync();
        var save = page.Locator("[data-pcb-pins-save]");
        await save.ClickAsync();
        // Save is disabled while it saves as well as after it, and a reload in between cuts the save off (#948's CI). "Map by number" is
        // disabled only while it saves, so it is enabled again when the save is over.
        await Pw.Expect(save).ToBeDisabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-pins-map]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-pins-save-failed]")).ToHaveCountAsync(0);
        await Pw.Expect(save).ToBeDisabledAsync(new() { Timeout = Timeout });
        await page.ReloadAsync();
        await Pw.Expect(PadOf(page, "1")).ToHaveValueAsync("2", new() { Timeout = Timeout });
        await Pw.Expect(PadOf(page, "2")).ToHaveValueAsync("1");
    }

    [Fact]
    public async Task The_parts_page_imports_a_KiCad_footprint_files_it_in_a_library_and_opens_it()
    {
        var page = await PcbPageAsync("pcb-parts");
        await page.GotoAsync("/po/pcb-parts");
        await Pw.Expect(page.Locator("[data-pcb-parts-loading]")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // A footprint and a file that is not KiCad's: the footprint is made, the other file is named.
        var chooser = await page.RunAndWaitForFileChooserAsync(() => page.Locator("[data-pcb-parts-import]").ClickAsync());
        await chooser.SetFilesAsync([KicadFootprintFile(), NotesFile()]);
        await Pw.Expect(page.Locator("[data-pcb-parts-notice]")).ToHaveTextAsync("Parts imported: 1.", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-parts-skipped]")).ToContainTextAsync("notes.txt");

        // The page shows what it made: the footprints, the user's own, the group of no library open.
        var row = page.Locator("[data-pcb-parts-group='mine/'] [data-pcb-parts-row='E2E_Pads_2']");
        await Pw.Expect(row).ToBeVisibleAsync(new() { Timeout = Timeout });
        await row.ClickAsync();
        var details = page.Locator("[data-pcb-parts-details]");
        await Pw.Expect(details).ToContainTextAsync("E2E_Pads_2", new() { Timeout = Timeout });

        // Library… files it under a library of the user's choosing.
        await page.Locator("[data-pcb-parts-library]").ClickAsync();
        await page.Locator("[data-pcb-parts-library-name]").FillAsync("E2E pads");
        await page.Locator("[data-pcb-parts-library-save]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-parts-group='mine/E2E pads']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-parts-error]")).ToHaveCountAsync(0);

        // Open takes the footprint to its editor.
        await page.Locator("[data-pcb-parts-open]").ClickAsync();
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
    }

    private static ILocator PadOf(IPage page, string pin) => page.Locator($"[data-pcb-pins-row='{pin}'] [data-pcb-pins-pad]");

    /// <summary>A pin's pads, typed as a user does: the panel reads the field when it changes, as it loses the focus.</summary>
    private static async Task SetPadAsync(IPage page, string pin, string pads)
    {
        var field = PadOf(page, pin);
        await field.FillAsync(pads);
        await field.PressAsync("Tab");
    }

    /// <summary>The entity count of the user's only drawing of a kind, as the drawing list answers it.</summary>
    private static Task<int> EntityCountAsync(IPage page, string kind) => page.EvaluateAsync<int>(
        "async (kind) => (await (await fetch(`/api/mercator/drawings?kind=${kind}`)).json()).drawings[0].entityCount",
        kind);

    /// <summary>A footprint written for this test, in KiCad's format: two pads and a silkscreen line. Invented data.</summary>
    private static FilePayload KicadFootprintFile() => new()
    {
        Name = "E2E_Pads_2.kicad_mod",
        MimeType = "text/plain",
        Buffer = Encoding.UTF8.GetBytes(string.Join('\n',
            "(footprint \"E2E_Pads_2\"",
            "  (version 20240108)",
            "  (generator \"handwritten\")",
            "  (layer \"F.Cu\")",
            "  (descr \"Two pads, written for an end-to-end test\")",
            "  (attr smd)",
            "  (fp_line (start -1.5 -0.8) (end 1.5 -0.8) (stroke (width 0.12) (type solid)) (layer \"F.SilkS\"))",
            "  (pad \"1\" smd rect (at -0.8 0) (size 0.9 1) (layers \"F.Cu\" \"F.Paste\" \"F.Mask\"))",
            "  (pad \"2\" smd rect (at 0.8 0) (size 0.9 1) (layers \"F.Cu\" \"F.Paste\" \"F.Mask\"))",
            ")",
            "")),
    };

    private static FilePayload NotesFile() => new()
    {
        Name = "notes.txt",
        MimeType = "text/plain",
        Buffer = Encoding.UTF8.GetBytes("Not a KiCad file.\n"),
    };
}

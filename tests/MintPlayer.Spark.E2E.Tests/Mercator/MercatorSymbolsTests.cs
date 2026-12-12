using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Using styles in a drawing, end to end (<c>docs/mercator_styles_symbols_PRD.md</c> M1, M4, M5): the Navigate size toggle
/// (D30), the drawing's scale in the status bar (D29), and Insert symbol with its picker (D27). Written without a run: the
/// symbol test needs the starter style drawing (D46) to hold at least one valid symbol.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorSymbolsTests : MercatorBrowserTest
{
    public MercatorSymbolsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>line.dxf, uploaded and open for editing on a desktop's screen (see MercatorDraftingTests).</summary>
    private async Task<IPage> OpenLineDrawingAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        return page;
    }

    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    [Fact]
    public async Task The_size_toggle_cycles_four_states_and_the_browser_remembers_it()
    {
        var page = await OpenLineDrawingAsync("size-toggle");
        // The size toggle is an item of the Windows menu (the re-group, D12). The menu closes after a choice, and keeps its
        // items in the page, hidden: so it is opened for each press, and a closed menu is one whose item is hidden.
        var toggle = page.Locator("[data-tool-window-size]");
        async Task PressAsync(string pressed, string mode)
        {
            await page.Locator("[data-tool-windows]").ClickAsync();
            await Pw.Expect(toggle).ToHaveAttributeAsync("aria-pressed", pressed);
            await toggle.ClickAsync();
            await Pw.Expect(toggle).ToBeHiddenAsync();
            await page.WaitForFunctionAsync("mode => localStorage.getItem('mercator.sizeMode') === mode", mode, new() { Timeout = Timeout });
        }

        // "As each item says" is not pressed; the three overrides are.
        await PressAsync("false", "printed");
        await PressAsync("true", "fixed");
        await PressAsync("true", "printedMin");

        // The fourth press is back to "as each item says".
        await PressAsync("true", "item");
        await page.Locator("[data-tool-windows]").ClickAsync();
        // The hidden item has the attribute too: Escape waits for the menu to be open, or it comes before the menu listens.
        await Pw.Expect(toggle).ToBeVisibleAsync();
        await Pw.Expect(toggle).ToHaveAttributeAsync("aria-pressed", "false");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(toggle).ToBeHiddenAsync();
    }

    [Fact]
    public async Task The_drawings_scale_shows_in_the_status_bar_and_one_undo_takes_a_change_back()
    {
        var page = await OpenLineDrawingAsync("drawing-scale");
        var scale = page.Locator("[data-viewer-scale] [data-drawing-scale]");

        // 1:500 is the default (D29).
        await Pw.Expect(scale).ToContainTextAsync("1:500", new() { Timeout = Timeout });
        await scale.ClickAsync();
        await page.Locator("[data-scale-choice='1000']").ClickAsync();
        await Pw.Expect(scale).ToContainTextAsync("1:1000", new() { Timeout = Timeout });

        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(scale).ToContainTextAsync("1:500", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task Insert_symbol_opens_its_picker_and_a_placed_symbol_is_an_undo_step()
    {
        var page = await OpenLineDrawingAsync("insert-symbol");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();

        await CommandAsync(page, "insertSymbol");
        var picker = page.Locator("[data-symbol-picker]");
        await Pw.Expect(picker).ToBeVisibleAsync(new() { Timeout = Timeout });

        // The first item of the starter that is a library symbol (the Point tab's own $PDMODE entry is not on this picker).
        var first = picker.Locator("[data-symbol-item]").First;
        await Pw.Expect(first).ToBeVisibleAsync(new() { Timeout = Timeout });
        await first.ClickAsync();
        await Pw.Expect(picker).ToBeHiddenAsync();

        // The command prompts for an insertion point: a click on the canvas gives it. The starter's first symbol ("Cross point")
        // is rotatable, so the rotation is asked next: Enter keeps 0 and places it, and the command asks for the next one.
        // The click waits for the prompt, as a user does: before it, a click on the canvas is a selection, not a point. It
        // presses the canvas through its locator, which waits for the picker's modal to finish fading out: a click at
        // the canvas's coordinates lands on that modal while it still covers the page.
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await Pw.Expect(prompt).ToHaveTextAsync(new Regex("insertion point", RegexOptions.IgnoreCase), new() { Timeout = Timeout });
        await page.Locator("[data-viewer-canvas]").ClickAsync();
        await Pw.Expect(prompt).ToHaveTextAsync(new Regex("rotation", RegexOptions.IgnoreCase), new() { Timeout = Timeout });
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync(new Regex("insertion point", RegexOptions.IgnoreCase), new() { Timeout = Timeout });

        // Copy on use and the INSERT are one command: one Undo step. Escape then ends the repeat.
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
    }
}

using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Placed symbols that follow their library, end to end (<c>docs/mercator_library_update_PRD.md</c> §1, M9): a symbol is drawn
/// and placed, its library changes, and the drawing that has it says so and takes the new shape; then the library is deleted
/// and made again under the same name, as it is when a user uploads a corrected one.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorLibraryUpdateTests : MercatorBrowserTest
{
    public MercatorLibraryUpdateTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>What a new style drawing is called (<c>NewStyleDrawingAction.DefaultName</c>), and so its symbols' group.</summary>
    private const string Library = "Style drawing";

    private const string OneChanged = "has changed";

    private static ILocator Prompt(IPage page) => page.Locator("[data-viewer-command-prompt]");

    private static ILocator Notice(IPage page) => page.Locator("[data-viewer-library-changed]");

    /// <summary>The symbol's row of the update dialog.</summary>
    private static ILocator Row(IPage page) => page.Locator($"[data-update-item='{Library}$Tree']");

    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    private async Task SavedAsync(IPage page) =>
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

    /// <summary>A circle on the current layer, by its centre and a point on it, from the command line.</summary>
    private async Task CircleAsync(IPage page, string radius)
    {
        await CommandAsync(page, "C");
        await CommandAsync(page, "0,0");
        await CommandAsync(page, $"{radius},0");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
    }

    /// <summary>Adds a circle to the library's Tree, and waits for that very edit to be stored: "saved" alone can still be the state before it.</summary>
    private async Task ChangeLibraryAsync(IPage page, string radius)
    {
        await page.RunAndWaitForResponseAsync(
            () => CircleAsync(page, radius),
            response => response.Request.Method == "PATCH" && response.Ok && new Uri(response.Url).AbsolutePath.EndsWith("/content", StringComparison.Ordinal),
            new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    /// <summary>A new style drawing with the symbol Tree, a circle of <paramref name="radius"/> millimetres on paper around its hotspot. Its page stays open.</summary>
    private async Task MakeLibraryAsync(IPage page, string radius)
    {
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "NewStyleDrawing");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await page.Locator("[data-style-add]").ClickAsync();
        await page.Locator("[data-style-layer-name]").FillAsync("Tree");
        await page.Locator("[data-style-layer-ok]").ClickAsync();
        var item = page.Locator("[data-style-item='Tree']");
        await Pw.Expect(item).ToBeVisibleAsync(new() { Timeout = Timeout });

        await CircleAsync(page, radius);
        await CommandAsync(page, "hotspot");
        await CommandAsync(page, "0,0");
        await CommandAsync(page, "");
        await Pw.Expect(item).ToHaveAttributeAsync("data-style-state", "valid", new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    /// <summary>Places Tree from the picker in the middle of the drawing, and ends the command.</summary>
    private async Task PlaceTreeAsync(IPage page)
    {
        await CommandAsync(page, "insertSymbol");
        var picker = page.Locator("[data-symbol-picker]");
        await picker.Locator($"[data-symbol-item='{Library}$Tree']").First.ClickAsync(new() { Timeout = Timeout });
        await Pw.Expect(picker).ToBeHiddenAsync();
        var insertion = new Regex("insertion point");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync(insertion, new() { Timeout = Timeout });
        // A new item is a print-size symbol that doesn't turn: the click places it, and the command asks for the next point.
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();
        await page.Locator("[data-viewer-canvas]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(Prompt(page)).ToHaveTextAsync(insertion, new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›");
        await SavedAsync(page);
    }

    /// <summary>Opens the dialog from the message, and updates what it ticks: Tree, for <paramref name="reason"/>.</summary>
    private async Task UpdateFromNoticeAsync(IPage page, string reason)
    {
        await Pw.Expect(Notice(page)).ToContainTextAsync(OneChanged, new() { Timeout = Timeout });
        // No window covers the message, also not the Layers window, which stands in its place on a narrower screen (D22).
        (await Notice(page).EvaluateAsync<bool>("""
            (notice) => {
              const { left, top, right, bottom } = notice.getBoundingClientRect();
              return [[left + 4, top + 4], [right - 4, top + 4], [left + 4, bottom - 4], [right - 4, bottom - 4]]
                .every(([x, y]) => notice.contains(document.elementFromPoint(x, y)));
            }
            """)).Should().BeTrue("the message stands above the windows");
        await page.Locator("[data-viewer-library-show]").ClickAsync();
        await Pw.Expect(Row(page)).ToHaveAttributeAsync("data-update-reason", reason, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-update-item]")).ToHaveCountAsync(1);
        // Both shapes are shown beside each other (D18).
        await Pw.Expect(Row(page).Locator("[data-update-before] svg")).ToBeVisibleAsync();
        await Pw.Expect(Row(page).Locator("[data-update-after] svg")).ToBeVisibleAsync();
        await page.Locator("[data-update-ok]").ClickAsync();
        await Pw.Expect(page.Locator("[data-update-styles]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await Pw.Expect(Notice(page)).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    [Fact]
    public async Task A_placed_symbol_follows_its_library_also_when_that_was_deleted_and_made_again()
    {
        var library = await SignedInPageAsync(Devices["desktop"], "library-update");
        await MakeLibraryAsync(library, "1");
        var first = $"drawings/{Uri.UnescapeDataString(new Uri(library.Url).AbsolutePath).Split('/')[^1]}";

        var drawing = await library.Context.NewPageAsync();
        await drawing.GotoAsync("/query/my-drawings");
        await UploadAsync(drawing, LineFile());
        await drawing.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(drawing);
        await PlaceTreeAsync(drawing);
        await Pw.Expect(Notice(drawing)).ToHaveCountAsync(0);

        // The library changes. The drawing says so when it opens again, and takes the new shape in one command.
        await library.BringToFrontAsync();
        await ChangeLibraryAsync(library, "2");
        await drawing.BringToFrontAsync();
        await drawing.ReloadAsync();
        await WaitForViewerAsync(drawing);
        await UpdateFromNoticeAsync(drawing, "newer");

        // One undo takes it back, so the message returns; redo takes the new shape again, and a fresh load has it.
        await drawing.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(Notice(drawing)).ToContainTextAsync(OneChanged, new() { Timeout = Timeout });
        await drawing.Locator("[data-viewer-redo]").ClickAsync();
        await Pw.Expect(Notice(drawing)).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await SavedAsync(drawing);
        await drawing.ReloadAsync();
        await WaitForViewerAsync(drawing);
        await CommandAsync(drawing, "updateFromLibrary");
        await Pw.Expect(drawing.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Every copy is current", new() { Timeout = Timeout });

        // The library is deleted, and one of the same name takes its place with a corrected symbol, as after an upload.
        await library.BringToFrontAsync();
        await library.GotoAsync("/query/my-drawings");
        var row = library.Locator($"bs-file-manager tbody tr[data-row-key='{first}']");
        // The drawing's name is a link, its last cell is not.
        await row.Locator("td").Last.ClickAsync(new() { Timeout = Timeout });
        await library.Locator("bs-file-manager [data-fm-command='delete']").ClickAsync();
        // The row goes before the server is asked, and the page load that follows would cut a request off that is still on its way.
        await library.RunAndWaitForResponseAsync(
            () => library.Locator("[data-library-dialog-ok]").ClickAsync(),
            response => response.Request.Method == "POST" && response.Ok && new Uri(response.Url).AbsolutePath == "/spark/po/delete-many",
            new() { Timeout = Timeout });
        await Pw.Expect(row).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await MakeLibraryAsync(library, "3");

        await drawing.BringToFrontAsync();
        await drawing.ReloadAsync();
        await WaitForViewerAsync(drawing);
        // "Not now" keeps the message away, in this browser, until the library changes again.
        await Pw.Expect(Notice(drawing)).ToContainTextAsync(OneChanged, new() { Timeout = Timeout });
        await drawing.Locator("[data-viewer-library-later]").ClickAsync();
        await Pw.Expect(Notice(drawing)).ToHaveCountAsync(0);
        await library.BringToFrontAsync();
        await ChangeLibraryAsync(library, "4");
        await drawing.BringToFrontAsync();
        await drawing.ReloadAsync();
        await WaitForViewerAsync(drawing);
        await UpdateFromNoticeAsync(drawing, "found");
    }
}

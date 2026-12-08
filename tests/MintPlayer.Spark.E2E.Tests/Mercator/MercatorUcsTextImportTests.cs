using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The coordinate systems, the text tools and import into the open drawing, end to end (<c>docs/mercator_styles_symbols_PRD.md</c>
/// D8 to D10, D37, D38, D11, D39 and D16, D45): a system made by two points turns the axis indicator and shows the axes drawn
/// on the drawing; a TEXT is written in the in-place editor and edited again by a double click; an MTEXT takes two paragraphs;
/// a DXF is imported into the drawing and one Undo takes it back.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorUcsTextImportTests : MercatorBrowserTest
{
    public MercatorUcsTextImportTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>line.dxf, uploaded and open for editing on a desktop's screen; where a drawing point is on the screen.</summary>
    private async Task<(IPage Page, Func<double, double, (double X, double Y)> Screen)> OpenAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / canvas.Width, 25.0 / canvas.Height) * 1.05;
        return (page, (x, y) =>
            (canvas.X + canvas.Width / 2.0 + (x - 152005) / unitsPerPixel, canvas.Y + canvas.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
    }

    /// <summary>Types a line into the command line and presses Enter (the strip is shown first, as a user would).</summary>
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
    public async Task A_system_by_two_points_turns_the_indicator_and_the_axes_are_drawn_on_the_drawing()
    {
        var (page, _) = await OpenAsync("ucs");
        var indicator = page.Locator("[data-viewer-axes]");
        await Pw.Expect(indicator).ToHaveAttributeAsync("aria-pressed", "false");
        await Pw.Expect(page.Locator("[data-viewer-axes-overlay]")).ToHaveCountAsync(0);

        // UCS: the origin, then a point on the X axis, 45 degrees from world X.
        await CommandAsync(page, "UCS");
        await CommandAsync(page, "152000,168000");
        await CommandAsync(page, "152010,168010");

        // The X arrow stands as the system's axis shows on the (unturned) screen: not at rest any more.
        await Pw.Expect(page.Locator("[data-viewer-axes] [data-axis-x]")).Not.ToHaveAttributeAsync("transform", "rotate(0)", new() { Timeout = Timeout });

        // Pressing the indicator draws the axes on the drawing, and it looks pressed.
        await indicator.ClickAsync();
        await Pw.Expect(indicator).ToHaveAttributeAsync("aria-pressed", "true");
        await Pw.Expect(page.Locator("[data-viewer-axes-overlay] text.axis-x")).ToHaveTextAsync("X");
        await Pw.Expect(page.Locator("[data-viewer-axes-overlay] text.axis-y")).ToHaveTextAsync("Y");

        // The readout names the system it reads in only when it has a name: a system by two points has none.
        await Pw.Expect(page.Locator("[data-coordinate-system]")).ToHaveCountAsync(0);
        await indicator.ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-axes-overlay]")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task A_text_is_written_in_place_and_edited_again_by_a_double_click()
    {
        var (page, screen) = await OpenAsync("text");
        var undo = page.Locator("[data-viewer-undo]");

        await CommandAsync(page, "TEXT");
        await CommandAsync(page, "152002,168004");
        await CommandAsync(page, "1");
        await CommandAsync(page, "0");
        var line = page.Locator("[data-text-line]");
        await Pw.Expect(line).ToBeVisibleAsync(new() { Timeout = Timeout });
        await line.FillAsync("Perceel 12");
        await line.PressAsync("Enter");
        await Pw.Expect(line).ToHaveCountAsync(0);
        await Pw.Expect(undo).ToBeEnabledAsync();
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // A double click on the text opens the editor with its value; a new one replaces it.
        var (x, y) = screen(152002.5, 168004.5);
        await page.Mouse.DblClickAsync((float)x, (float)y);
        await Pw.Expect(line).ToHaveValueAsync("Perceel 12", new() { Timeout = Timeout });
        await line.FillAsync("Perceel 13");
        await line.PressAsync("Enter");
        await Pw.Expect(line).ToHaveCountAsync(0);
        await page.Mouse.DblClickAsync((float)x, (float)y);
        await Pw.Expect(line).ToHaveValueAsync("Perceel 13", new() { Timeout = Timeout });
        await line.PressAsync("Escape");
        await Pw.Expect(line).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task An_mtext_takes_two_paragraphs()
    {
        var (page, _) = await OpenAsync("mtext");
        await CommandAsync(page, "MT");
        await CommandAsync(page, "152001,168003");
        await CommandAsync(page, "152008,168001");
        var field = page.Locator("[data-text-field]");
        await Pw.Expect(field).ToBeVisibleAsync(new() { Timeout = Timeout });
        await field.PressSequentiallyAsync("Eerste");
        await field.PressAsync("Enter");
        await field.PressSequentiallyAsync("Tweede");
        await Pw.Expect(page.Locator("[data-text-bold]")).ToBeVisibleAsync();
        await field.PressAsync("Control+Enter");
        await Pw.Expect(field).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_dxf_is_imported_into_the_drawing_and_one_undo_takes_it_back()
    {
        var (page, _) = await OpenAsync("import");
        var undo = page.Locator("[data-viewer-undo]");
        await Pw.Expect(undo).ToBeDisabledAsync();

        await page.Locator("[data-viewer-import]").ClickAsync();
        await page.Locator("[data-import-file]").SetInputFilesAsync(LineFile());
        await page.Locator("[data-import-start]").ClickAsync();

        // The dialog closes when the file is placed (the modal stays mounted, hidden, so it can animate); the import is one command.
        await Pw.Expect(page.Locator("[data-import-start]")).ToBeHiddenAsync(new() { Timeout = Timeout });
        await Pw.Expect(undo).ToBeEnabledAsync(new() { Timeout = Timeout });
        await undo.ClickAsync();
        await Pw.Expect(undo).ToBeDisabledAsync(new() { Timeout = Timeout });
    }
}

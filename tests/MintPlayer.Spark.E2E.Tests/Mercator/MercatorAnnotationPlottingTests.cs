using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Stage 4's scenarios, end to end (<c>docs/mercator_annotation_plotting_PRD.md</c> §6): a sheet and its PDF (D9, D13), the
/// labels, the table of coordinates and the check before plotting of a boundary plan (D7, D8, D12), a correction that the
/// dimension follows (D6), a dimension of another program that is changed and saved (D28), and a scale bar on a sheet
/// (D1). Invented data only. Written without a run.
/// <para>
/// What the drawing holds is read from the DXF the app exports (<see cref="ExportDxfAsync"/>), as a user's other program would.
/// Scenario 1 uses Mercator's plain "A3 plain" template, and scenario 2 the Length field of the New sheet form.
/// </para>
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorAnnotationPlottingTests : MercatorBrowserTest
{
    public MercatorAnnotationPlottingTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>
    /// <paramref name="file"/> uploaded and open for editing on a desktop's screen, with the end points as the running snaps
    /// and no confirmation panel on a plain spot of a shape. Its lines run from (152000, 168000 + 10k) by (10, 5): zoom
    /// extents puts (152005, 168012.5) at the canvas's centre (see MercatorPointOnShapeTests).
    /// </summary>
    private async Task<(IPage Page, Func<double, double, (double X, double Y)> Screen)> OpenAsync(string name, FilePayload file)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        // The app's origin first: a page that has not navigated has no localStorage to write to.
        await page.GotoAsync("/query/my-drawings");
        await page.EvaluateAsync("(json) => localStorage.setItem('mercator.drafting', json)", """{"kinds":["endpoint"],"osnap":true,"confirm":false}""");
        await UploadAsync(page, file);
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await SavedAsync(page);
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var box = (await canvas.BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        return (page, (x, y) => (box.X + box.Width / 2.0 + (x - 152005) / unitsPerPixel, box.Y + box.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
    }

    private static Task ClickAtAsync(IPage page, (double X, double Y) at) => page.Mouse.ClickAsync((float)at.X, (float)at.Y);

    private static ILocator Prompt(IPage page) => page.Locator("[data-viewer-command-prompt]");

    /// <summary>The command has ended (the prompt is idle) and its change is stored.</summary>
    private static async Task DoneAsync(IPage page)
    {
        await Pw.Expect(Prompt(page)).ToHaveTextAsync("›", new() { Timeout = Timeout });
        // The status goes to "saving" a moment after the command ends: without this pause the next line reads the old "saved".
        await page.WaitForTimeoutAsync(500);
        await SavedAsync(page);
    }

    /// <summary>
    /// The parcel (a closed polyline) is selected by a click on its top edge, away from the hatch inside it. The selection's outlines
    /// are no count of shapes (a shape draws one per piece), so the test waits for the first. It is attached, not "visible": a
    /// level piece has a box of no height, which Playwright counts as hidden.
    /// </summary>
    private static async Task SelectParcelAsync(IPage page, Func<double, double, (double X, double Y)> screen)
    {
        await ClickAtAsync(page, screen(152003, 168009));
        await Pw.Expect(page.Locator("[data-viewer-selected]").First).ToBeAttachedAsync(new() { Timeout = Timeout });
    }

    /// <summary>A command that opens a form and, once the form's button is pressed, the form is gone again.</summary>
    private static async Task AnswerFormAsync(IPage page, string form, string ok)
    {
        await Pw.Expect(page.Locator(form)).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator(ok).ClickAsync();
        await Pw.Expect(page.Locator(form)).ToHaveCountAsync(0, new() { Timeout = Timeout });
    }

    /// <summary>
    /// The checking form, listed by PLOTCHECK, closed again. Its content goes at once, but its modal covers the canvas until it
    /// has faded out: a click on the drawing before then lands on the modal and selects nothing (seen by hand, 2026-12-15). Its
    /// footer stays in the page, hidden, once it has.
    /// </summary>
    private static async Task<string> PlotCheckTextAsync(IPage page)
    {
        await CommandAsync(page, "plotCheck");
        var form = page.Locator("[data-plot-check]");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        var text = await form.InnerTextAsync();
        var close = page.Locator("[data-plot-check-close]");
        await close.ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await Pw.Expect(close).ToBeHiddenAsync(new() { Timeout = Timeout });
        return text;
    }

    /// <summary>A new sheet (the form's defaults: A3, landscape) opened as the active layout.</summary>
    /// <summary>A new sheet with the form's own name, shown: its name.</summary>
    private static async Task<string> NewSheetAsync(IPage page)
    {
        await CommandAsync(page, "sheetNew");
        var form = page.Locator("[data-sheet-dialog]");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        var name = await page.Locator("[data-sheet-name]").InputValueAsync();
        await page.Locator("[data-sheet-apply]").ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await ShowSheetAsync(page, name);
        return name;
    }

    /// <summary>The drawing opened again in the same page: a new session, which has touched none of its records.</summary>
    private async Task ReopenAsync(IPage page)
    {
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await SavedAsync(page);
    }

    /// <summary>The views of the drawing's sheets in the exported DXF: every VIEWPORT but a paper's own (ID 1, group 69).</summary>
    private static List<DxfFile.Record> ViewsOf(DxfFile dxf)
        => dxf.Records.Where(r => r.Type == "VIEWPORT" && r.Values(69).Any(id => id.Trim() != "1")).ToList();

    /// <summary>A view's model units per paper unit: its height in the model (group 45) over its height on the paper (group 41).</summary>
    private static double ModelPerPaper(DxfFile.Record view)
        => double.Parse(view.Values(45).First(), CultureInfo.InvariantCulture) / double.Parse(view.Values(41).First(), CultureInfo.InvariantCulture);

    /// <summary>A view over the whole sheet showing the whole drawing at 1:<paramref name="scale"/>, the way MVIEW asks.</summary>
    private static async Task AddViewAsync(IPage page, int scale)
    {
        await RunAsync(page, "viewAdd", "S", "A", "T", scale.ToString(CultureInfo.InvariantCulture), "");
        await DoneAsync(page);
    }

    /// <summary>The drawing exported as DXF and downloaded: the file's bytes (§5.43).</summary>
    private static async Task<DxfFile> ExportDxfAsync(IPage page)
    {
        // Without the File System Access API the worker answers with the file and the page downloads it.
        await page.EvaluateAsync("() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true })");
        await page.Locator("[data-viewer-export]").ClickAsync();
        await page.Locator("[data-export-format='dxf']").ClickAsync();
        var download = await page.RunAndWaitForDownloadAsync(() => page.Locator("[data-export-start]").ClickAsync(), new() { Timeout = Timeout });
        var bytes = await File.ReadAllBytesAsync(await download.PathAsync());
        // The form closes itself; its modal covers the canvas until it has faded out (its footer stays in the page, hidden).
        await Pw.Expect(page.Locator("[data-export-start]")).ToBeHiddenAsync(new() { Timeout = Timeout });
        return new DxfFile(Encoding.UTF8.GetString(bytes));
    }

    /// <summary>The page size of the first page of a PDF the app wrote: its MediaBox, as points (1/72 inch), short side first.</summary>
    private static (double Short, double Long) FirstPageOf(byte[] pdf)
    {
        var text = Encoding.Latin1.GetString(pdf);
        text.Should().StartWith("%PDF-", "the download is a PDF");
        var box = Regex.Match(text, @"/MediaBox\s*\[\s*0\s+0\s+(?<w>[\d.]+)\s+(?<h>[\d.]+)\s*\]");
        box.Success.Should().BeTrue("the first page has a MediaBox");
        var sides = new[]
        {
            double.Parse(box.Groups["w"].Value, CultureInfo.InvariantCulture),
            double.Parse(box.Groups["h"].Value, CultureInfo.InvariantCulture),
        };
        return (sides.Min(), sides.Max());
    }

    /// <summary>
    /// The PDF the plot dialog writes for the sheet that is open (Ctrl+P, PDF and the sheets of the open layout are the form's
    /// defaults): the dialog shows its preview with no error first.
    /// </summary>
    private static async Task<byte[]> PlotOpenSheetAsync(IPage page)
    {
        // Ctrl+P is a key of the canvas: a click on its corner gives it the focus, away from the sheet's paper and the command line.
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Position = new() { X = 5, Y = 5 } });
        await page.Keyboard.PressAsync("Control+P");
        var form = page.Locator("[data-plot]");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-plot-picture] img")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-plot-failed]")).ToHaveCountAsync(0);
        var start = page.Locator("[data-plot-start]");
        await Pw.Expect(start).ToBeEnabledAsync(new() { Timeout = Timeout });
        var download = await page.RunAndWaitForDownloadAsync(() => start.ClickAsync(), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-plot-done]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-plot-failed]")).ToHaveCountAsync(0);
        return await File.ReadAllBytesAsync(await download.PathAsync());
    }

    /// <summary>
    /// The sheet that the form just made, opened as the active layout by its name: the line drawing has a sheet of its own already
    /// (AutoCAD's Layout1), so the new one is not the second button.
    /// </summary>
    private static async Task ShowSheetAsync(IPage page, string name)
    {
        var sheet = page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });
        await Pw.Expect(sheet).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await sheet.ClickAsync();
        await Pw.Expect(sheet).ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    /// <summary>
    /// A sheet from one of Mercator's plain templates (D24), at 1:<paramref name="scale"/>. The list is made in the browser from
    /// the starter, so its row appears a moment after the form opens.
    /// </summary>
    private static async Task SheetFromTemplateAsync(IPage page, string template, int scale)
    {
        await CommandAsync(page, "sheetFromTemplate");
        var form = page.Locator("[data-sheet-dialog]");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator($"[data-template='{template}'] [data-template-pick]").ClickAsync(new() { Timeout = Timeout });
        await page.Locator("[data-sheet-name]").FillAsync("Plan 1");
        await page.Locator("[data-sheet-scale]").FillAsync(scale.ToString(CultureInfo.InvariantCulture));
        await page.Locator("[data-sheet-apply]").ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await ShowSheetAsync(page, "Plan 1");
    }

    /// <summary>
    /// Types <paramref name="value"/> into the title block's field <paramref name="tag"/> with ATTEDIT. The block is picked by a
    /// click on one of its row lines. The paper is fitted in the canvas whole (centred, 5 % room). On the plain A3 template the
    /// paper space's origin is the printable area's lower left corner, 10 mm in, so the paper runs from (-10, -10) to (410, 287);
    /// the title block is the strip of 80 mm at the printable area's right, x 320 to 400, with 7 rows of 16 mm from its top at
    /// y 277. The line under each row is tried, at the strip's middle, until a click picks the insert. A wide screen opens with the
    /// tool windows floating down the drawing's right edge, over the title block, so they are closed first, as a user would. A
    /// window's × closes the tab it shows, so a window of several tabs takes a click for each.
    /// </summary>
    private static async Task FillTitleBlockAsync(IPage page, string tag, string value)
    {
        var windows = page.Locator(".dock-floating");
        // A window and its tabs (a window of one pane shows none): one of them goes with every click.
        var parts = page.Locator(".dock-floating, .dock-floating [role='tab']");
        for (var clicks = 0; clicks < 30 && await windows.CountAsync() > 0; clicks++)
        {
            var before = await parts.CountAsync();
            await windows.First.Locator(".dock-floating__close").ClickAsync();
            await Pw.Expect(parts).Not.ToHaveCountAsync(before, new() { Timeout = Timeout });
        }
        await Pw.Expect(windows).ToHaveCountAsync(0, new() { Timeout = Timeout });
        var box = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(420.0 / box.Width, 297.0 / box.Height) * 1.05;
        (double X, double Y) Paper(double x, double y) => (box.X + box.Width / 2.0 + (x - 200) / unitsPerPixel, box.Y + box.Height / 2.0 - (y - 138.5) / unitsPerPixel);

        var values = page.Locator("[data-attribute-values]");
        for (var row = 1; row <= 7; row++)
        {
            await CommandAsync(page, "attedit");
            await Pw.Expect(Prompt(page)).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
            // The line under a row, at the strip's middle.
            await ClickAtAsync(page, Paper(360, 277 - 16 * row));
            try
            {
                await Pw.Expect(values).ToBeVisibleAsync(new() { Timeout = 3000 });
            }
            catch (PlaywrightException)
            {
                await page.Keyboard.PressAsync("Escape");
                continue;
            }
            var field = page.Locator($"[data-attvalue='{tag}']");
            await Pw.Expect(field).ToBeVisibleAsync(new() { Timeout = Timeout });
            await field.FillAsync(value);
            await page.Locator("[data-attvalues-apply]").ClickAsync();
            await Pw.Expect(values).ToHaveCountAsync(0, new() { Timeout = Timeout });
            await DoneAsync(page);
            return;
        }
        throw new Xunit.Sdk.XunitException("No click on the title block's row lines picked an insert.");
    }

    [Fact]
    public async Task A_sheet_from_the_plain_A3_template_has_its_scale_in_the_title_block_and_plots_to_an_A3_page()
    {
        var (page, _) = await OpenAsync("sheet-plot", LineFile());
        await SheetFromTemplateAsync(page, "Plain A3", 250);
        await FillTitleBlockAsync(page, "CLIENT", "Test client");

        // The PDF's text is in subset fonts inside compressed streams, so what the title block holds is read from the DXF.
        var dxf = await ExportDxfAsync(page);
        var attributes = dxf.Records.Where(r => r.Type == "ATTRIB").ToList();
        attributes.Should().Contain(r => r.Values(2).Contains("CLIENT") && r.Values(1).Contains("Test client"), "the client field holds what was typed");
        attributes.Should().Contain(r => r.Values(2).Contains("SCALE") && r.Values(1).Contains("1:250"), "the scale field fills itself from the view");

        var pdf = await PlotOpenSheetAsync(page);

        // A3 is 297 x 420 mm: 841.89 x 1190.55 points, whichever way the sheet lies.
        var (shortSide, longSide) = FirstPageOf(pdf);
        Math.Abs(shortSide - 841.89).Should().BeLessThan(1.5);
        Math.Abs(longSide - 1190.55).Should().BeLessThan(1.5);
    }

    [Fact]
    public async Task A_long_sheet_of_A1_by_2600_mm_plots_to_that_page_and_keeps_its_length_in_the_page_setup()
    {
        var (page, _) = await OpenAsync("long-sheet", LineFile());
        await CommandAsync(page, "sheetNew");
        var form = page.Locator("[data-sheet-dialog]");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("select[data-sheet-size], [data-sheet-size] select").First.SelectOptionAsync(new SelectOptionValue { Label = "A1" });
        await page.Locator("[data-sheet-length]").FillAsync("2600");
        await Pw.Expect(page.Locator("[data-sheet-length-refused]")).ToHaveCountAsync(0);
        var name = await page.Locator("[data-sheet-name]").InputValueAsync();
        await page.Locator("[data-sheet-apply]").ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await ShowSheetAsync(page, name);
        await AddViewAsync(page, 500);

        // Page setup shows the length, and OK with no change keeps it.
        await CommandAsync(page, "sheetSetup");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-sheet-length]")).ToHaveValueAsync("2600", new() { Timeout = Timeout });
        await page.Locator("[data-sheet-apply]").ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await DoneAsync(page);

        await CommandAsync(page, "sheetSetup");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-sheet-length]")).ToHaveValueAsync("2600", new() { Timeout = Timeout });
        await page.Locator("[data-sheet-cancel]").ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // A1 is 594 mm high: 1683.78 points by 2600 mm: 7370.08 points.
        var (shortSide, longSide) = FirstPageOf(await PlotOpenSheetAsync(page));
        Math.Abs(shortSide - 1683.78).Should().BeLessThan(1.5);
        Math.Abs(longSide - 7370.08).Should().BeLessThan(1.5);
    }

    [Fact]
    public async Task A_parcel_gets_the_length_of_every_side_and_a_table_of_coordinates_and_the_check_misses_the_north_arrow()
    {
        var (page, screen) = await OpenAsync("boundary-plan", PlaneWithBorderFile());

        // The parcel is the closed polyline of 4 by 4 m. Nothing in the drawing says 4 m yet.
        (await ExportDxfAsync(page)).Numbers().Should().NotContain(4.0);
        await page.Keyboard.PressAsync("Escape");

        await SelectParcelAsync(page, screen);
        await CommandAsync(page, "boundaryLabels");
        await AnswerFormAsync(page, "[data-boundary-labels]", "[data-boundary-labels-ok]");
        await DoneAsync(page);

        await SelectParcelAsync(page, screen);
        await CommandAsync(page, "coordinateTable");
        await AnswerFormAsync(page, "[data-coordinate-table]", "[data-coordinate-ok]");
        await Pw.Expect(Prompt(page)).ToContainTextAsync("corner of the table", new() { Timeout = Timeout });
        await CommandAsync(page, "152010,168040");
        await DoneAsync(page);

        // Four sides of 4 m, each with its length, and the table with the corner's easting.
        var numbers = (await ExportDxfAsync(page)).Numbers();
        numbers.Count(n => Math.Abs(n - 4.0) < 0.001).Should().BeGreaterThanOrEqualTo(4, "every side has its length");
        numbers.Should().Contain(152001.0, "the table of coordinates lists the corners");

        var check = await PlotCheckTextAsync(page);
        check.Should().Contain("There is no north arrow");
        check.Should().NotContain("There is no table of coordinates");
    }

    [Fact]
    public async Task A_corner_moved_by_its_grip_changes_the_dimension_and_the_check_says_the_table_is_out_of_date_until_it_is_refreshed()
    {
        var (page, screen) = await OpenAsync("correction", PlaneWithBorderFile());

        // A table of coordinates of the parcel.
        await SelectParcelAsync(page, screen);
        await CommandAsync(page, "coordinateTable");
        await AnswerFormAsync(page, "[data-coordinate-table]", "[data-coordinate-ok]");
        await Pw.Expect(Prompt(page)).ToContainTextAsync("corner of the table", new() { Timeout = Timeout });
        await CommandAsync(page, "152010,168040");
        await DoneAsync(page);

        // A dimension on the bottom side, from corner to corner (the end point snaps, so it follows the corners).
        await CommandAsync(page, "dimLinear");
        await Pw.Expect(Prompt(page)).ToContainTextAsync("First point", new() { Timeout = Timeout });
        await ClickAtAsync(page, screen(152001, 168005));
        await Pw.Expect(Prompt(page)).ToContainTextAsync("Second point", new() { Timeout = Timeout });
        await ClickAtAsync(page, screen(152005, 168005));
        await Pw.Expect(Prompt(page)).ToContainTextAsync("Where does the dimension line go", new() { Timeout = Timeout });
        // Typed, as the table's corner is. This prompt has options, and the command line lists them above its input with the last
        // lines of its log: that strip covers the lower part of the drawing, so a click there lands on the strip (seen by hand, 2026-12-15).
        await CommandAsync(page, "152003,168003");
        await DoneAsync(page);

        var before = (await ExportDxfAsync(page)).Numbers();
        before.Should().Contain(4.0, "the dimension shows the side's length");
        before.Should().NotContain(6.0);
        (await PlotCheckTextAsync(page)).Should().NotContain("The table of coordinates differs from the corners");

        // The bottom right corner moves 2 m east, by its grip: select the parcel, click the grip, click the new place.
        await SelectParcelAsync(page, screen);
        await ClickAtAsync(page, screen(152005, 168005));
        await Pw.Expect(page.Locator("[data-viewer-grip][data-grip='hot']")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await ClickAtAsync(page, screen(152007, 168005));
        await Pw.Expect(page.Locator("[data-viewer-grip][data-grip='hot']")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await page.WaitForTimeoutAsync(500);
        await SavedAsync(page);
        await page.Keyboard.PressAsync("Escape");

        var after = (await ExportDxfAsync(page)).Numbers();
        after.Should().Contain(6.0, "the dimension follows its corner");
        after.Should().NotContain(152007.0, "the table is not made again by itself");
        (await PlotCheckTextAsync(page)).Should().Contain("The table of coordinates differs from the corners");

        // The refresh command brings the table in line, and the check no longer says so.
        await CommandAsync(page, "tablesRefresh");
        await DoneAsync(page);
        (await ExportDxfAsync(page)).Numbers().Should().Contain(152007.0);
        (await PlotCheckTextAsync(page)).Should().NotContain("The table of coordinates differs from the corners");
    }

    [Fact]
    public async Task A_dimension_of_another_program_gets_a_typed_text_that_the_saved_DXF_holds()
    {
        var (page, screen) = await OpenAsync("other-program", new FilePayload
        {
            Name = "dimension.dxf",
            MimeType = "application/dxf",
            Buffer = MercatorTestHost.DimensionDrawing(),
        });

        // A click on the dimension line selects the dimension, which DIMTEXT then takes (noun, then verb).
        await ClickAtAsync(page, screen(152003, 168008));
        await Pw.Expect(page.Locator("[data-viewer-selected]").First).ToBeAttachedAsync(new() { Timeout = Timeout });
        await RunAsync(page, "dimText", "6.00 per deed");
        await DoneAsync(page);

        var dxf = await ExportDxfAsync(page);
        var dimension = dxf.Records.Where(r => r.Type == "DIMENSION" && r.Block is null).ToList().Should().ContainSingle().Which;
        dimension.Values(1).Should().Contain("6.00 per deed", "the typed text is the dimension's own text");
        dxf.Texts().Should().Contain(t => t.Contains("per deed", StringComparison.Ordinal), "its block shows the typed text");
    }

    [Fact]
    public async Task A_scale_bar_for_20_m_at_1_to_500_is_40_mm_long_on_a_sheet_in_millimetres()
    {
        var (page, _) = await OpenAsync("scale-bar", LineFile());
        await NewSheetAsync(page);
        await AddViewAsync(page, 500);

        // Follow the view (Enter keeps "yes"), start at (20, 20) on the paper, 40 mm long on paper: 20 m at 1:500.
        await RunAsync(page, "scaleBar", "", "20,20", "40");
        await DoneAsync(page);

        var dxf = await ExportDxfAsync(page);
        var bars = dxf.Blocks().Where(b => b.Records.Any(r => r.Type == "MTEXT" && r.Values(1).Any(t => t.Contains("20 m", StringComparison.Ordinal)))).ToList();
        var bar = bars.Should().ContainSingle().Which;
        var xs = bar.Records.Where(r => r.Type == "LWPOLYLINE").SelectMany(r => r.Values(10)).Select(v => double.Parse(v, CultureInfo.InvariantCulture)).ToList();
        xs.Should().NotBeEmpty("the bar is drawn as boxes");
        Math.Abs(xs.Max() - xs.Min() - 40.0).Should().BeLessThan(0.05, "a bar of 20 m at 1:500 is 40 mm on paper");
    }

    [Fact]
    public async Task A_view_changed_after_the_drawing_is_opened_again_stays_in_its_sheet_and_the_sheet_can_still_be_deleted()
    {
        // D38: a sheet command saved a view it had read from its cell, and that this session had not touched, in the head as well, and the
        // drawing no longer opened ("Record … is loaded twice"); a sheet deleted so could not be saved at all ("no place to be saved in").
        var (page, _) = await OpenAsync("view-reopened", LineFile());
        var sheet = await NewSheetAsync(page);
        await AddViewAsync(page, 500);
        // A view of its own id, not 1: a reader takes the VIEWPORT with id 1 for the paper (D40).
        var before = ModelPerPaper(ViewsOf(await ExportDxfAsync(page)).Should().ContainSingle().Which);

        await ReopenAsync(page);
        await ShowSheetAsync(page, sheet);
        // The sheet holds the view alone (its paper's own viewport is not drawn, D34), so ALL selects just the view.
        await RunAsync(page, "viewScale", "ALL", "", "250");
        await DoneAsync(page);

        await ReopenAsync(page);
        var after = ModelPerPaper(ViewsOf(await ExportDxfAsync(page)).Should().ContainSingle().Which);
        after.Should().BeCloseTo(before / 2, before * 1e-6, "the view went from 1:500 to 1:250, and it is the one view of the drawing");

        await ShowSheetAsync(page, sheet);
        await CommandAsync(page, "sheetDelete");
        var form = page.Locator("[data-sheet-dialog]");
        await Pw.Expect(form).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-sheet-apply]").ClickAsync();
        await Pw.Expect(form).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await SavedAsync(page);

        await ReopenAsync(page);
        var tab = page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(sheet)}\\s*$") });
        await Pw.Expect(tab).ToHaveCountAsync(0, new() { Timeout = Timeout });
        ViewsOf(await ExportDxfAsync(page)).Should().BeEmpty("the sheet went with its view");
    }

    /// <summary>A DXF file read as records: each entity, table record or block marker, with its section, its block and its groups.</summary>
    private sealed class DxfFile
    {
        public sealed record Record(string Type, string Section, string? Block, IReadOnlyList<(int Code, string Value)> Groups)
        {
            public IEnumerable<string> Values(int code) => Groups.Where(g => g.Code == code).Select(g => g.Value);
        }

        public sealed record BlockOf(string Name, IReadOnlyList<Record> Records);

        public DxfFile(string text)
        {
            var lines = text.Split('\n').Select(l => l.TrimEnd('\r')).ToArray();
            var section = "";
            string? block = null;
            Record? current = null;
            var groups = new List<(int, string)>();

            void Flush()
            {
                if (current is null) return;
                Records.Add(current with { Groups = groups.ToArray() });
                groups.Clear();
                current = null;
            }

            for (var i = 0; i + 1 < lines.Length; i += 2)
            {
                if (!int.TryParse(lines[i].Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var code)) continue;
                var value = lines[i + 1];
                if (code == 0)
                {
                    Flush();
                    if (value == "ENDBLK") block = null;
                    current = new Record(value, section, block, []);
                    continue;
                }
                if (current is null) continue;
                groups.Add((code, value));
                if (code != 2) continue;
                if (current.Type == "SECTION") section = value;
                else if (current.Type == "BLOCK") block = value;
            }
            Flush();
        }

        public List<Record> Records { get; } = [];

        /// <summary>The blocks other than the two spaces, each with its entities (without the BLOCK and ENDBLK markers).</summary>
        public IEnumerable<BlockOf> Blocks() => Records
            .Where(r => r.Block is not null && r.Type != "BLOCK")
            .GroupBy(r => r.Block!)
            .Where(g => !g.Key.StartsWith("*Model_Space", StringComparison.OrdinalIgnoreCase) && !g.Key.StartsWith("*Paper_Space", StringComparison.OrdinalIgnoreCase))
            .Select(g => new BlockOf(g.Key, g.ToList()));

        /// <summary>The text of every TEXT and MTEXT, in model space, on a sheet and in a block, without the formatting codes.</summary>
        public IEnumerable<string> Texts() => Records
            .Where(r => r.Type is "TEXT" or "MTEXT")
            .SelectMany(r => r.Values(1))
            .Select(Plain);

        /// <summary>The texts that are a number and nothing else (a length, a coordinate, a corner's name).</summary>
        public List<double> Numbers() => Texts()
            .Select(t => double.TryParse(t.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) ? (double?)n : null)
            .Where(n => n is not null)
            .Select(n => n!.Value)
            .ToList();

        // MTEXT's codes: "\fArial|b0;", "\H2.5;", "\P" and the braces round a run.
        private static string Plain(string text) => Regex.Replace(text, @"\\[A-Za-z][^;\\]*;|[{}]", "").Replace("\\P", " ", StringComparison.Ordinal);
    }
}

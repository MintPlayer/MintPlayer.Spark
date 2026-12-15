using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Mercator's drafting end to end (<c>docs/mercator_PRD.md</c> §5.33 to §5.36, Stage 2): a command typed into the command
/// line draws into the edit layer (M1), which the canvas shows and the object snaps find; Undo and Redo take it away and
/// back; the palette (Ctrl+K) runs a command by its name; an edit is saved, and one tab at a time edits (M4).
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorDraftingTests : MercatorBrowserTest
{
    public MercatorDraftingTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>
    /// line.dxf (or <paramref name="file"/>, a drawing with its extents), uploaded and open on a desktop's screen; and where
    /// a drawing point is on the screen. Its lines run from (152000, 168000 + 10k) by (10, 5): zoom extents puts
    /// (152005, 168012.5) at the canvas's centre (see MercatorViewerTests).
    /// </summary>
    private async Task<(IPage Page, LocatorBoundingBoxResult Canvas, Func<double, double, (double X, double Y)> Screen)> OpenLineDrawingAsync(string name, FilePayload? file = null, string device = "desktop")
    {
        var page = await SignedInPageAsync(Devices[device], name);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, file ?? LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();
        // An edit needs the lease (§5.36): with it, the saves' status shows.
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / canvas.Width, 25.0 / canvas.Height) * 1.05;
        return (page, canvas, (x, y) =>
            (canvas.X + canvas.Width / 2.0 + (x - 152005) / unitsPerPixel, canvas.Y + canvas.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
    }

    /// <summary>
    /// Zoom Out once in the Navigate window (§5.50: twice the drawing units per pixel, about the canvas's centre), and where
    /// a drawing point is then. Zoom extents leaves the lines 0.375 units (about 8 px) from the canvas's top and bottom
    /// (<c>FIT_MARGIN</c> 1.05), too little room for a lasso round them: a lasso that started below the bottom line started
    /// below the canvas, and drew nothing (PR #765's first CI run).
    /// </summary>
    private static async Task<Func<double, double, (double X, double Y)>> ZoomOutAsync(IPage page, Func<double, double, (double X, double Y)> screen)
    {
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var (cx, cy) = (canvas.X + canvas.Width / 2.0, canvas.Y + canvas.Height / 2.0);
        (double X, double Y) Zoomed(double x, double y)
        {
            var (sx, sy) = screen(x, y);
            return (cx + (sx - cx) / 2, cy + (sy - cy) / 2);
        }
        // Zoom is in the View window (the re-group, D12), a tab of the stack that opens on Select.
        await page.Locator(".dock-tab[data-pane='navigate']").ClickAsync();
        await Tool(page, "navigate", "zoomOut").ClickAsync();
        // The top line where it is drawn now: before the zoom, that spot lay between the middle line and the top one.
        await WaitForPixelsAsync(page, Around(Zoomed, 152004, 168022), lit => lit > 0, "the view zoomed out");
        // Select back in front, as the stack opened: the callers arm the lasso, which View's tab hides.
        await page.Locator(".dock-tab[data-pane='select']").ClickAsync();
        return Zoomed;
    }

    /// <summary>
    /// The properties panel of the shape at a screen point (#811 D1), a little below it, as the old Style dialog's tests
    /// pressed: see <see cref="MercatorBrowserTest.OpenPropertiesAsync"/>.
    /// </summary>
    private static async Task OpenShapePropertiesAsync(IPage page, double x, double y) =>
        await OpenPropertiesAsync(page, await CanvasPositionAsync(page, x, y + 2));

    /// <summary>The colour index the properties panel shows for the shape it is open on.</summary>
    private static ILocator ChosenColorIndex(IPage page) => PropertiesField(page, "ColorIndex").Locator("[data-color-index-chosen]");

    /// <summary>
    /// A page point as a position on the canvas, for a press through the canvas's locator, which waits until nothing
    /// covers that point: a modal's full-screen <c>.modal</c> while it fades out, where a press at page coordinates
    /// (<c>page.Mouse</c>) would land (CI run 47445281610).
    /// </summary>
    private static async Task<Position> CanvasPositionAsync(IPage page, double x, double y)
    {
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        return new() { X = (float)(x - canvas.X), Y = (float)(y - canvas.Y) };
    }

    [Fact]
    public async Task A_line_typed_into_the_command_line_shows_snaps_and_goes_with_undo()
    {
        var (page, canvas, screen) = await OpenLineDrawingAsync("drafting");

        // A vertical line at x = 152008 from y = 168006 to 168022 crosses the middle one and stays 2 units (60 pixels)
        // from every other line's points.
        var start = screen(152008, 168006);
        var end = screen(152008, 168022);
        // A strip around the line where nothing else is drawn: between the middle line and the top one.
        var strip = new Clip
        {
            X = (float)(start.X - 4),
            Y = (float)screen(0, 168020).Y,
            Width = 8,
            Height = (float)(screen(0, 168016).Y - screen(0, 168020).Y),
        };
        (await LitPixelsAsync(page, strip)).Should().Be(0, "nothing is drawn there before the line");

        // Typing on the page goes into the command line (§5.34).
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Position = new() { X = 5, Y = canvas.Height / 2 } });
        await page.Keyboard.TypeAsync("L");
        var input = page.Locator("[data-viewer-command-input]");
        await Pw.Expect(input).ToHaveValueAsync("L");
        await page.Keyboard.PressAsync("Enter");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await input.FillAsync("152008,168006");
        await input.PressAsync("Enter");
        await Pw.Expect(prompt).ToContainTextAsync("Next point");
        await input.FillAsync("@0,16");
        await input.PressAsync("Enter");
        await Pw.Expect(prompt).ToContainTextAsync("Undo (U)");
        // Enter on an empty line ends LINE.
        await input.PressAsync("Enter");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();

        // The edit layer is drawn (§5.33).
        await WaitForPixelsAsync(page, strip, lit => lit > 0, "the line drawn into the edit layer shows");

        // It snaps: DI measures between its endpoints, picked a few pixels off them.
        await input.FillAsync("DI");
        await input.PressAsync("Enter");
        await page.Mouse.ClickAsync((float)start.X + 4, (float)start.Y + 3);
        await page.Mouse.ClickAsync((float)end.X - 3, (float)end.Y - 4);
        await Pw.Expect(page.Locator("[data-viewer-readout] [data-readout='distance']")).ToContainTextAsync("16.000 m", new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");

        // Undo takes it away; Ctrl+Y brings it back.
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-redo]")).ToBeEnabledAsync();
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();
        await WaitForPixelsAsync(page, strip, lit => lit == 0, "the line is gone after Undo");
        await page.Keyboard.PressAsync("Control+y");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await WaitForPixelsAsync(page, strip, lit => lit > 0, "the line is back after Redo");

        // The palette runs a command by its name.
        // A new account is on the Pythagoras preset (D8), where the palette is Ctrl+Shift+K and Ctrl+K is "Bewerk kenmerken" (the properties panel, #811 D6).
        await page.Keyboard.PressAsync("Control+Shift+K");
        var search = page.Locator("[data-palette-search]");
        await Pw.Expect(search).ToBeFocusedAsync();
        await search.FillAsync("poin");
        await Pw.Expect(page.Locator("[data-palette-command]").First).ToHaveAttributeAsync("data-palette-command", "point");
        await search.PressAsync("Enter");
        await Pw.Expect(prompt).ToContainTextAsync("Point");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("*Cancelled*");
    }

    [Fact]
    public async Task A_circle_and_a_polygon_take_typed_values_and_their_defaults()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("drawing-tools");
        var prompt = page.Locator("[data-viewer-command-prompt]");

        // CIRCLE (§5.35): its options named, the centre typed, then the radius at a distance prompt.
        await CommandAsync(page, "C");
        await Pw.Expect(prompt).ToContainTextAsync("Center of circle [3P / 2P / Ttr (tan tan radius) (T)]");
        await CommandAsync(page, "152008,168014");
        await Pw.Expect(prompt).ToContainTextAsync("Radius");
        await CommandAsync(page, "2");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();

        // Its quadrants snap: DI from the top one to the bottom one, each picked a few pixels off.
        await CommandAsync(page, "DI");
        var top = screen(152008, 168016);
        var bottom = screen(152008, 168012);
        await page.Mouse.ClickAsync((float)top.X + 3, (float)top.Y - 2);
        await page.Mouse.ClickAsync((float)bottom.X - 2, (float)bottom.Y + 3);
        await Pw.Expect(page.Locator("[data-viewer-readout] [data-readout='distance']")).ToContainTextAsync("4.000 m", new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");

        // POLYGON: Enter takes the defaults the prompts show, a count's and a choice's.
        await CommandAsync(page, "POL");
        await Pw.Expect(prompt).ToContainTextAsync("Number of sides <4>");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToContainTextAsync("Center of polygon");
        await CommandAsync(page, "152003,168003");
        await Pw.Expect(prompt).ToContainTextAsync("<I>");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToContainTextAsync("Radius");
        await CommandAsync(page, "@1,0");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).Not.ToContainTextAsync("Not a point");
    }

    /// <summary>A vertical strip around x where line.dxf draws nothing, between its middle line and its top one.</summary>
    private static Clip EmptyStrip(Func<double, double, (double X, double Y)> screen, double x, double from, double to)
    {
        var (sx, _) = screen(x, 0);
        return new Clip
        {
            X = (float)(sx - 4),
            Y = (float)screen(0, to).Y,
            Width = 8,
            Height = (float)(screen(0, from).Y - screen(0, to).Y),
        };
    }

    /// <summary>LINE through the command line, from a point by a relative offset, ended with Enter.</summary>
    private static async Task LineAsync(IPage page, string from, string by)
    {
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, "L");
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await CommandAsync(page, from);
        await Pw.Expect(prompt).ToContainTextAsync("Next point");
        await CommandAsync(page, by);
        await Pw.Expect(prompt).ToContainTextAsync("Undo (U)");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
    }

    [Fact]
    public async Task A_line_is_saved_another_tab_waits_for_the_lease_and_sees_the_holders_lines_live()
    {
        // The first tab takes the lease (D4, §5.36) as it opens.
        var (page, _, screen) = await OpenLineDrawingAsync("saving");
        var save = page.Locator("[data-viewer-save]");

        await LineAsync(page, "152008,168006", "@0,16");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // A second tab opens the drawing from the server: the line is in its cell. The first tab holds the lease, so the
        // second only looks.
        var second = await page.Context.NewPageAsync();
        await second.SetViewportSizeAsync(page.ViewportSize!.Width, page.ViewportSize.Height);
        await second.GotoAsync(page.Url);
        await WaitForViewerAsync(second);
        await Pw.Expect(second.Locator("[data-viewer-lease='elsewhere']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Tool(second, "draw", "line")).ToBeDisabledAsync();
        // A tab that only looks pans (§5.53, lasso PRD D10): Select and Lasso are off, in the Select window; Pan is in View.
        await Pw.Expect(Tool(second, "select", "select")).ToBeDisabledAsync();
        await Pw.Expect(Tool(second, "select", "lasso")).ToBeDisabledAsync();
        await second.Locator(".dock-tab[data-pane='navigate']").ClickAsync();
        await Pw.Expect(Tool(second, "navigate", "pan")).ToHaveAttributeAsync("aria-pressed", "true");
        await WaitForPixelsAsync(second, EmptyStrip(screen, 152008, 168016, 168020), lit => lit > 0, "the saved line is in the drawing");

        // "Edit here" asks the holder, which hands it over.
        await second.Locator("[data-viewer-edit-here]").ClickAsync();
        await page.Locator("[data-viewer-hand-over-yes]").ClickAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-lease='elsewhere']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(second.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // The second tab's line shows in the first as soon as it is saved: the live channel.
        var strip = EmptyStrip(screen, 152002, 168013, 168019);
        (await LitPixelsAsync(page, strip)).Should().Be(0, "nothing is drawn there yet");
        await LineAsync(second, "152002,168006", "@0,16");
        await Pw.Expect(second.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await WaitForPixelsAsync(page, strip, lit => lit > 0, "the other tab's saved line shows live");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();
    }

    [Fact]
    public async Task A_saved_line_is_drawn_into_the_rasters_over_it()
    {
        // 6,000 lines: the import keeps a raster over their top node (over T = 4,096 primitives, §5.16).
        var page = await SignedInPageAsync(Devices["desktop"], "rasters");
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, ManyLinesFile(6000));
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        // The route names the document (`d/Drawings%2F{key}`); the viewer names its key.
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;

        var index = await IndexAsync(page, key);
        var version = index.GetProperty("version").GetInt64();
        var generation = index.GetProperty("generation").GetString()!;
        var top = index.GetProperty("rasters").EnumerateArray()
            .Select(r => r.GetProperty("raster").GetString()!)
            .MaxBy(name => int.Parse(name.Split(':')[1], CultureInfo.InvariantCulture))!;
        // 1,000 units below every line of the file, in the same level-14 top node (64 units a pixel): nothing there yet.
        const double x = 154_000, y = 167_000;
        (await RasterAlphaAsync(page, key, generation, top, x, y)).Should().Be(0, "nothing is drawn at ({0}, {1}) yet", x, y);

        // A line there, saved: the editor draws the rasters over it again (§5.36) and stores them at the save's version.
        await LineAsync(page, "154000,166900", "@0,200");
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        long topVersion;
        while ((topVersion = RasterVersion(index = await IndexAsync(page, key), top)) <= version && DateTime.UtcNow < deadline)
            await page.WaitForTimeoutAsync(250);
        topVersion.Should().Be(version + 1, "the top raster is drawn again at the save's version");
        index.GetProperty("version").GetInt64().Should().Be(version + 1);
        index.GetProperty("complete").GetBoolean().Should().BeTrue();
        (await RasterAlphaAsync(page, key, generation, top, x, y)).Should().BeGreaterThan(0, "the saved line is in the raster");
    }

    [Fact]
    public async Task Lines_picked_or_crossed_are_erased_saved_and_undone()
    {
        var (page, canvas, screen) = await OpenLineDrawingAsync("erasing");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var selected = page.Locator("[data-viewer-selected]");
        // A piece of each of line.dxf's three lines (y = 168000 + 10k + (x − 152000) / 2), where no other line comes near.
        // The bottom one's is at x = 152009, clear of the command line's panel, which covers its left part.
        var bottom = Around(screen, 152009, 168004.5);
        var middle = Around(screen, 152004, 168012);
        var top = Around(screen, 152004, 168022);
        foreach (var clip in new[] { bottom, middle, top }) (await LitPixelsAsync(page, clip)).Should().BeGreaterThan(0, "line.dxf draws its three lines");
        var entities = EntitiesOf(await IndexAsync(page, key));

        // A tab that edits selects from its cells' snaps (§5.37): a click on the middle line picks it, and Delete erases it.
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(selected).ToHaveCountAsync(1);
        await page.Keyboard.PressAsync("Delete");
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await WaitForPixelsAsync(page, middle, lit => lit == 0, "the erased line is gone from its cell's tiles");
        (await LitPixelsAsync(page, bottom)).Should().BeGreaterThan(0, "only the picked line goes");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities - 1, "the erase is saved to the line's cell");

        // Undo puts it back, and the save with it.
        await page.Keyboard.PressAsync("Control+z");
        await WaitForPixelsAsync(page, middle, lit => lit > 0, "the line is back after Undo");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities);

        // Select (§5.53): a click picks, and a click on nothing, with no key held, lets go of the selection (owner). Halfway
        // between the middle line and the top one, nothing is within the pick radius.
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(selected).ToHaveCountAsync(1);
        var (nx, ny) = screen(152004, 168017);
        await page.Mouse.ClickAsync((float)nx, (float)ny);
        await Pw.Expect(selected).ToHaveCountAsync(0);

        // A mouse's drag draws a window (§5.53): right to left, a crossing, which takes what it touches: the bottom line's
        // right end and the middle line's. ERASE then erases them at once (noun-verb, D30).
        var (ax, ay) = screen(152011, 168014.8);
        var (bx, by) = screen(152008, 168004);
        await page.Mouse.MoveAsync((float)ax, (float)ay);
        await page.Mouse.DownAsync();
        await page.Mouse.MoveAsync((float)bx, (float)by, new() { Steps = 5 });
        await Pw.Expect(page.Locator("[data-viewer-select-window]")).ToHaveCountAsync(1);
        await page.Mouse.UpAsync();
        await Pw.Expect(page.Locator("[data-viewer-select-window]")).ToHaveCountAsync(0);
        await Pw.Expect(selected).ToHaveCountAsync(2);
        await CommandAsync(page, "E");
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await WaitForPixelsAsync(page, bottom, lit => lit == 0, "the bottom line is erased");
        await WaitForPixelsAsync(page, middle, lit => lit == 0, "the middle line is erased");
        (await LitPixelsAsync(page, top)).Should().BeGreaterThan(0, "the crossing did not reach the top line");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities - 2);

        // The save measured the lines' cell again (annotation PRD D32): the erased lines made its lower side, and its box is
        // the top line's now. Zoom extents fits that line alone (found by the owner, 2026-12-15: a shape erased far away kept
        // the extents for good). On the top line once it fits; under the three lines' fit, nothing is drawn there.
        var extents = CellsBox(await IndexAsync(page, key));
        extents.Zip(new[] { 152000.0, 168020, 152010, 168025 }, (got, line) => Math.Abs(got - line)).Max()
            .Should().BeLessThan(1e-6, $"the cells' box is the top line's, not {string.Join(", ", extents)}");
        var fitted = FittedToTopLine(canvas);
        var onTop = Around(fitted, 152006, 168023);
        (await LitPixelsAsync(page, onTop)).Should().Be(0, "the view still fits the three lines");
        await CommandAsync(page, "ZE");
        await WaitForPixelsAsync(page, onTop, lit => lit > 0, "zoom extents fits the top line alone");

        // Opened again, the drawing is as saved, and opens fitted to the top line.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await WaitForPixelsAsync(page, onTop, lit => lit > 0, "the top line is drawn after the reload, fitted to the view");
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities - 2, "the two lines stay erased");
    }

    /// <summary>The drawing's cells' boxes together (minX, minY, maxX, maxY): the extents a view opens on.</summary>
    private static double[] CellsBox(JsonElement index)
    {
        var boxes = index.GetProperty("cells").EnumerateArray()
            .Select(cell => cell.GetProperty("box"))
            .Where(box => box.ValueKind == JsonValueKind.Array)
            .Select(box => box.EnumerateArray().Select(value => value.GetDouble()).ToArray())
            .ToArray();
        return [boxes.Min(box => box[0]), boxes.Min(box => box[1]), boxes.Max(box => box[2]), boxes.Max(box => box[3])];
    }

    /// <summary>
    /// Where a drawing point is on the screen once zoom extents fits line.dxf's top line alone, from (152000, 168020) to
    /// (152010, 168025), as <see cref="OpenLineDrawingAsync"/> works it out for the three lines.
    /// </summary>
    private static Func<double, double, (double X, double Y)> FittedToTopLine(LocatorBoundingBoxResult canvas)
    {
        var unitsPerPixel = Math.Max(10.0 / canvas.Width, 5.0 / canvas.Height) * 1.05;
        return (x, y) => (canvas.X + canvas.Width / 2.0 + (x - 152005) / unitsPerPixel, canvas.Y + canvas.Height / 2.0 - (y - 168022.5) / unitsPerPixel);
    }

    /// <summary>
    /// A freehand drag with the mouse (lasso PRD M3): down at the first point, a few moves to each next one, and up when
    /// <paramref name="release"/>. The points are in the drawing; the first move decides window or crossing (D6).
    /// </summary>
    private static async Task DragPathAsync(IPage page, Func<double, double, (double X, double Y)> screen, (double X, double Y)[] path, bool release = true)
    {
        var (x0, y0) = screen(path[0].X, path[0].Y);
        await page.Mouse.MoveAsync((float)x0, (float)y0);
        await page.Mouse.DownAsync();
        foreach (var (x, y) in path.Skip(1))
        {
            var (sx, sy) = screen(x, y);
            await page.Mouse.MoveAsync((float)sx, (float)sy, new() { Steps = 4 });
        }
        if (release) await page.Mouse.UpAsync();
    }

    /// <summary>A finger's taps (lasso PRD M4), one at each drawing point.</summary>
    private static async Task TapPointsAsync(IPage page, Func<double, double, (double X, double Y)> screen, params (double X, double Y)[] points)
    {
        foreach (var (x, y) in points)
        {
            var (sx, sy) = screen(x, y);
            await page.Touchscreen.TapAsync((float)sx, (float)sy);
        }
    }

    /// <summary>A one-finger drag by <paramref name="dx"/> CSS pixels from a point (a pan, D5): Playwright has no swipe, so the touch events come through CDP.</summary>
    private static async Task SwipeAsync(IPage page, double x, double y, double dx)
    {
        var cdp = await page.Context.NewCDPSessionAsync(page);
        async Task Send(string type, double at) => await cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object>
        {
            ["type"] = type,
            ["touchPoints"] = type == "touchEnd" ? Array.Empty<object>() : new object[] { new Dictionary<string, object> { ["x"] = at, ["y"] = y } },
        });
        await Send("touchStart", x);
        for (var step = 1; step <= 8; step++) await Send("touchMove", x + dx * step / 8);
        await Send("touchEnd", x + dx);
    }

    [Fact]
    public async Task A_finger_draws_a_lasso_polygon_with_taps_closes_it_with_the_check_pans_between_taps_cancels_with_the_cross_and_adds()
    {
        var (page, _, opened) = await OpenLineDrawingAsync("lasso-touch", device: "tablet");
        var selected = page.Locator("[data-viewer-selected]");
        var outline = page.Locator("[data-viewer-select-lasso]");
        var check = page.Locator("[data-viewer-lasso-close]");
        var cross = page.Locator("[data-viewer-lasso-cancel]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var screen = await ZoomOutAsync(page, opened);
        await Tool(page, "select", "lasso").ClickAsync();

        // Taps place vertices and never pick (D4): the first one lies on the middle line and selects nothing. The check
        // is disabled until three are down (D19), and the first vertex is a close target (D18).
        (double X, double Y)[] everything = [(151998, 167998), (152012, 167998), (152012, 168027), (151998, 168027)];
        await TapPointsAsync(page, screen, (152005, 168012.5));
        await Pw.Expect(page.Locator("[data-viewer-lasso-first]")).ToHaveCountAsync(1);
        await Pw.Expect(check).ToBeDisabledAsync();
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await cross.ClickAsync();
        await Pw.Expect(outline).ToHaveCountAsync(0);

        // Four taps and the check: the polygon holds all three lines, a window, because the second vertex lies right (D6).
        await TapPointsAsync(page, screen, everything);
        await Pw.Expect(outline).Not.ToHaveClassAsync(new Regex("crossing"));
        await Pw.Expect(check).ToBeEnabledAsync();
        await check.ClickAsync();
        await Pw.Expect(outline).ToHaveCountAsync(0);
        await Pw.Expect(selected).ToHaveCountAsync(3);

        // The cross cancels an open polygon (D17): the selection stays.
        await TapPointsAsync(page, screen, (152001, 168003), (152009, 168003), (152009, 168007));
        await Pw.Expect(outline).ToHaveCountAsync(1);
        await cross.ClickAsync();
        await Pw.Expect(outline).ToHaveCountAsync(0);
        await Pw.Expect(check).ToHaveCountAsync(0);
        await Pw.Expect(selected).ToHaveCountAsync(3);

        // A tap near the first vertex closes it too (D4): a window round the bottom line replaces the selection.
        (double X, double Y)[] bottom = [(151999.7, 167999), (152010.5, 167999), (152010.5, 168006), (151999.7, 168006)];
        await TapPointsAsync(page, screen, bottom);
        await TapPointsAsync(page, screen, (151999.7, 167999.1));
        await Pw.Expect(outline).ToHaveCountAsync(0);
        await Pw.Expect(selected).ToHaveCountAsync(1);

        // Add adds (D19): with the toggle on, a polygon round the top line joins the bottom one.
        await Tool(page, "select", "selectAdd").ClickAsync();
        (double X, double Y)[] top = [(151999.7, 168018), (152010.5, 168018), (152010.5, 168026), (151999.7, 168026)];
        await TapPointsAsync(page, screen, top);
        await check.ClickAsync();
        await Pw.Expect(selected).ToHaveCountAsync(2);
        await Tool(page, "select", "selectAdd").ClickAsync();

        // A one-finger drag between taps pans and keeps the vertices (D4, D5): the outline moves with the view.
        await page.Keyboard.PressAsync("Escape");
        var (px, py) = screen(152005, 168012.5);
        await TapPointsAsync(page, screen, (151999.7, 168008.5), (152011, 168008.5));
        var before = await outline.GetAttributeAsync("points");
        await SwipeAsync(page, px, py + 150, 60);
        await Pw.Expect(outline).ToHaveCountAsync(1);
        var after = await outline.GetAttributeAsync("points");
        after.Should().NotBe(before, "the outline follows the pan");
        after!.Split(' ').Should().HaveCount(2, "the pan placed no vertex and lost none");
        var firstBefore = double.Parse(before!.Split(' ')[0].Split(',')[0], CultureInfo.InvariantCulture);
        var firstAfter = double.Parse(after.Split(' ')[0].Split(',')[0], CultureInfo.InvariantCulture);
        (firstAfter - firstBefore).Should().BeCloseTo(60, 5, "the first vertex moved with the 60 px pan");
    }

    /// <summary>A two-finger pinch about a page point, the fingers <paramref name="from"/> to <paramref name="to"/> CSS px apart, through CDP.</summary>
    private static async Task PinchAsync(IPage page, double x, double y, double from, double to)
    {
        var cdp = await page.Context.NewCDPSessionAsync(page);
        async Task Send(string type, double apart) => await cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object>
        {
            ["type"] = type,
            ["touchPoints"] = type == "touchEnd" ? Array.Empty<object>() : new object[]
            {
                new Dictionary<string, object> { ["x"] = x - apart / 2, ["y"] = y, ["id"] = 1 },
                new Dictionary<string, object> { ["x"] = x + apart / 2, ["y"] = y, ["id"] = 2 },
            },
        });
        await Send("touchStart", from);
        for (var step = 1; step <= 8; step++) await Send("touchMove", from + (to - from) * step / 8);
        await Send("touchEnd", to);
    }

    [Fact]
    public async Task On_a_phone_the_lassos_check_and_cross_stay_clear_of_Enter_a_tap_by_the_first_vertex_closes_and_a_pinch_keeps_the_vertices()
    {
        // Spike S3's emulated half (lasso PRD §5, D19), at a phone's 390 × 844 with touch. At a "Select objects" prompt the
        // command line's strip lies over the canvas's bottom, its ↵ at the right: the check and the cross must stay clear.
        var (page, _, _) = await OpenLineDrawingAsync("lasso-phone", device: "phone");
        var outline = page.Locator("[data-viewer-select-lasso]");
        var check = page.Locator("[data-viewer-lasso-close]");
        var cross = page.Locator("[data-viewer-lasso-cancel]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        await Tool(page, "select", "lasso").ClickAsync();
        await CommandAsync(page, "E");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToContainTextAsync("Select objects");
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var strip = (await page.Locator("[data-viewer-command-shown]").BoundingBoxAsync())!;
        var enter = (await page.Locator("[data-viewer-command-enter]").BoundingBoxAsync())!;
        (enter.Y >= strip.Y).Should().BeTrue("↵ is in the strip");

        // Both buttons a 44 px target, on the canvas, above the strip and its ↵, and off the finger at the last vertex.
        async Task PlacedAsync(string where, (double X, double Y)? finger = null)
        {
            foreach (var button in new[] { check, cross })
            {
                var box = (await button.BoundingBoxAsync())!;
                (box.Width >= 44 && box.Height >= 44).Should().BeTrue($"{where}: a 44 px target, not {box.Width} × {box.Height}");
                (box.X >= canvas.X && box.X + box.Width <= canvas.X + canvas.Width && box.Y >= canvas.Y)
                    .Should().BeTrue($"{where}: on the canvas, not at ({box.X}, {box.Y})");
                (box.Y + box.Height <= strip.Y).Should().BeTrue($"{where}: above the strip at {strip.Y}, not down to {box.Y + box.Height}");
                if (finger is var (x, y))
                    (x >= box.X && x <= box.X + box.Width && y >= box.Y && y <= box.Y + box.Height)
                        .Should().BeFalse($"{where}: the finger at the last vertex does not cover it");
            }
        }

        // In open space, left of the middle: the pair stands right of the last vertex and above it.
        await page.Touchscreen.TapAsync(canvas.X + 60, canvas.Y + 80);
        await page.Touchscreen.TapAsync(canvas.X + 160, canvas.Y + 80);
        await page.Touchscreen.TapAsync(canvas.X + 160, canvas.Y + 200);
        await Pw.Expect(check).ToBeEnabledAsync();
        await PlacedAsync("in open space", (canvas.X + 160, canvas.Y + 200));
        ((await check.BoundingBoxAsync())!.X > canvas.X + 160).Should().BeTrue("left of the middle, the pair stands right of the last vertex");

        // A tap within the close target of the first vertex (24 px, D18) closes the polygon.
        await page.Touchscreen.TapAsync(canvas.X + 60 + 12, canvas.Y + 80 + 10);
        await Pw.Expect(outline).ToHaveCountAsync(0);
        await Pw.Expect(check).ToHaveCountAsync(0);

        // By the ↵: the last vertex just above the strip at the right edge, where the pair is clamped clear of it.
        var (cornerX, cornerY) = (canvas.X + canvas.Width - 20, strip.Y - 10);
        await page.Touchscreen.TapAsync(canvas.X + 40, strip.Y - 150);
        await page.Touchscreen.TapAsync(canvas.X + canvas.Width - 60, strip.Y - 150);
        await page.Touchscreen.TapAsync(cornerX, cornerY);
        await Pw.Expect(check).ToBeEnabledAsync();
        await PlacedAsync("by the Enter", (cornerX, cornerY));

        // A pinch zooms about the fingers and keeps the vertices; the pair stays on the canvas.
        var before = (await outline.GetAttributeAsync("points"))!;
        await PinchAsync(page, canvas.X + canvas.Width / 2, canvas.Y + canvas.Height / 2, 80, 240);
        await Pw.Expect(outline).Not.ToHaveAttributeAsync("points", before);
        var after = (await outline.GetAttributeAsync("points"))!;
        after.Split(' ').Should().HaveCount(3, "the pinch placed no vertex and lost none");
        await PlacedAsync("after a pinch");

        // The cross cancels the open polygon.
        await cross.ClickAsync();
        await Pw.Expect(outline).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task A_lasso_selects_by_window_or_crossing_adds_with_shift_cancels_with_escape_and_a_click_picks()
    {
        var (page, _, opened) = await OpenLineDrawingAsync("lasso");
        var selected = page.Locator("[data-viewer-selected]");
        var outline = page.Locator("[data-viewer-select-lasso]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var screen = await ZoomOutAsync(page, opened);
        // Lasso is armed in the Navigate window (M1).
        await Tool(page, "select", "lasso").ClickAsync();

        // Left to right is a window (D6): this concave loop holds the middle line (y = 168010 to 168015) wholly, and its spike
        // crosses the top line without holding it, so only the middle line is taken. The bottom line is outside.
        (double, double)[] concave =
        [
            (151999.7, 168008.5), (152011, 168008.5), (152011, 168017), (152006, 168017),
            (152006, 168023), (152004, 168023), (152004, 168017), (151999.7, 168017),
        ];
        await DragPathAsync(page, screen, concave, release: false);
        await Pw.Expect(outline).ToHaveCountAsync(1);
        await Pw.Expect(outline).Not.ToHaveClassAsync(new Regex("crossing"));
        await page.Mouse.UpAsync();
        await Pw.Expect(outline).ToHaveCountAsync(0);
        await Pw.Expect(selected).ToHaveCountAsync(1);

        // Escape cancels a lasso in progress (D17): the selection stays as it was.
        await DragPathAsync(page, screen, [(152009, 168021.5), (152002, 168021.5), (152002, 168009)], release: false);
        await Pw.Expect(outline).ToHaveCountAsync(1);
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(outline).ToHaveCountAsync(0);
        await page.Mouse.UpAsync();
        await Pw.Expect(selected).ToHaveCountAsync(1);

        // Right to left is a crossing (D6), drawn green: the same shape takes what it touches, the middle line and the top one.
        (double X, double Y)[] leftward = [(152009, 168021.5), (152002, 168021.5), (152002, 168009), (152009, 168009)];
        await DragPathAsync(page, screen, leftward, release: false);
        await Pw.Expect(outline).ToHaveClassAsync(new Regex("crossing"));
        await page.Mouse.UpAsync();
        await Pw.Expect(selected).ToHaveCountAsync(2);

        // Shift adds (§5.53): a window lasso round the bottom line joins the two.
        (double X, double Y)[] bottom = [(151999.7, 167999), (152010.5, 167999), (152010.5, 168006), (151999.7, 168006)];
        await page.Keyboard.DownAsync("Shift");
        await DragPathAsync(page, screen, bottom);
        await page.Keyboard.UpAsync("Shift");
        await Pw.Expect(selected).ToHaveCountAsync(3);

        // A click on nothing lets go (D17), and a click on a line picks it as Select's does (D3).
        var (nx, ny) = screen(152004, 168017);
        await page.Mouse.ClickAsync((float)nx, (float)ny);
        await Pw.Expect(selected).ToHaveCountAsync(0);
        var (mx, my) = screen(152004, 168012);
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(selected).ToHaveCountAsync(1);
    }

    [Fact]
    public async Task Erase_with_nothing_selected_takes_a_lasso_at_its_prompt_and_Enter_erases_what_it_held()
    {
        var (page, _, opened) = await OpenLineDrawingAsync("lasso-erase");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var selected = page.Locator("[data-viewer-selected]");
        var entities = EntitiesOf(await IndexAsync(page, key));
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var screen = await ZoomOutAsync(page, opened);
        var top = Around(screen, 152004, 168022);
        var bottom = Around(screen, 152009, 168004.5);
        await Tool(page, "select", "lasso").ClickAsync();

        await CommandAsync(page, "E");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToContainTextAsync("Select objects");
        // The prompt follows the remembered tool (D7): a lasso round the bottom line, left to right.
        await DragPathAsync(page, screen, [(151999.7, 167999), (152010.5, 167999), (152010.5, 168006), (151999.7, 168006)]);
        await Pw.Expect(selected).ToHaveCountAsync(1);
        await CommandAsync(page, "");
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await WaitForPixelsAsync(page, bottom, lit => lit == 0, "the lassoed line is erased");
        (await LitPixelsAsync(page, top)).Should().BeGreaterThan(0, "the top line was not in the lasso");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities - 1);
    }

    [Fact]
    public async Task A_lines_style_is_set_in_the_properties_panel_then_copied_and_pasted_with_double_clicks()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("styling");
        var save = page.Locator("[data-viewer-save]");
        var selected = page.Locator("[data-viewer-selected]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        // line.dxf's middle line and its top one, where no other line comes near.
        var (mx, my) = screen(152004, 168012);
        var (tx, ty) = screen(152004, 168022);

        // A right click on a shape selects it and opens its menu; its Properties is the one style editor
        // (docs/mercator_style_editor_PRD.md D1). One kind selected: one form, no tabs (D2).
        await OpenShapePropertiesAsync(page, mx, my);
        await Pw.Expect(selected).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-properties-tabs]")).ToHaveCountAsync(0);
        // The colour is a mode, then the index grid (§5.55, D72); each committed field is a saved edit of its own (D5).
        var field = (string name) => PropertiesField(page, name);
        await field("ColorMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Index colour" });
        await field("ColorIndex").Locator("[data-aci='1']").ClickAsync();
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);

        // Pythagoras' Ctrl+K, its "Bewerk kenmerken", opens the panel on the selection (D6): the line read again.
        await page.Keyboard.PressAsync("Control+K");
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);

        // Ctrl+Shift+double click copies the middle line's style, and Ctrl+double click pastes it onto the top line. Neither
        // is a default (§4.4: Ctrl+Shift takes the current properties, Ctrl does nothing), so the user binds them (D28).
        await BindStyleGesturesAsync(page);
        var canvas = page.Locator("[data-viewer-canvas]");
        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, mx, my + 2),
            Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift],
        });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Style copied from LINE");
        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, tx, ty + 2),
            Modifiers = [KeyboardModifier.Control],
        });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await OpenShapePropertiesAsync(page, tx, ty);
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
    }

    /// <summary>
    /// #811 problem 1 (<c>docs/mercator_style_editor_PRD.md</c> D7): the Linetype list offers the style library's line
    /// styles beside the drawing's own linetypes and the built-ins, among them the starter style drawing's (styles PRD
    /// D46), which every user reads. One picked is copied into the drawing with the edit, and the line keeps it.
    /// </summary>
    [Fact]
    public async Task A_starter_line_style_is_picked_from_the_Linetype_list_of_the_properties_panel()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("library-linetype");
        var save = page.Locator("[data-viewer-save]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);

        await OpenShapePropertiesAsync(page, mx, my);
        var linetype = PropertiesField(page, "Linetype");
        await PropertiesField(page, "LinetypeMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Specific value" });
        await Pw.Expect(linetype.Locator("input")).ToHaveValueAsync("Continuous", new() { Timeout = Timeout });
        // The picker's grid lists the candidates: the starter's Fence is a library line style ("Starter › Fence"). The
        // library's line styles come after the drawing's own linetype and the 14 built-in ones, so past the grid's first
        // page of 10: the search finds it, as a user would.
        await linetype.Locator("button").First.ClickAsync();
        var search = page.Locator(".reference-modal spark-search-box input");
        await search.WaitForAsync(new() { Timeout = Timeout });
        await search.FillAsync("Fence");
        await page.Locator(".reference-modal tbody tr", new() { HasText = "Fence" }).First.ClickAsync(new() { Timeout = Timeout });
        await Pw.Expect(linetype.Locator("input")).ToHaveValueAsync(new Regex("Fence"), new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);

        // Read again from the drawing: the line's linetype is the copied line style.
        await OpenShapePropertiesAsync(page, mx, my);
        await Pw.Expect(PropertiesField(page, "Linetype").Locator("input")).ToHaveValueAsync(new Regex("Fence"), new() { Timeout = Timeout });
    }

    /// <summary>
    /// Gives the line at a screen point colour index 1 in the properties panel, and closes the panel. Two edits, two undo
    /// steps: the colour's mode (with the default index, 7), then the index (#811 D5).
    /// </summary>
    private static async Task SetIndexColorAsync(IPage page, double x, double y)
    {
        await OpenShapePropertiesAsync(page, x, y);
        await PropertiesField(page, "ColorMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Index colour" });
        await PropertiesField(page, "ColorIndex").Locator("[data-aci='1']").ClickAsync();
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);
    }

    /// <summary>Copies the middle line's style (Ctrl+Shift+double click, away from its grips), after giving it colour index 1.</summary>
    private static async Task CopyMiddleLineStyleAsync(IPage page, double mx, double my)
    {
        await BindStyleGesturesAsync(page);
        await SetIndexColorAsync(page, mx, my);
        await page.Locator("[data-viewer-canvas]").DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, mx, my + 2),
            Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift],
        });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Style copied from LINE");
    }

    private async Task PasteOnTopLineAtAsync(string name, double worldX, double worldY)
    {
        var (page, _, screen) = await OpenLineDrawingAsync(name);
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        var (tx, ty) = screen(152004, 168022);
        var (px, py) = screen(worldX, worldY);
        await CopyMiddleLineStyleAsync(page, mx, my);
        await page.Locator("[data-viewer-canvas]").DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, px, py),
            Modifiers = [KeyboardModifier.Control],
        });
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await OpenShapePropertiesAsync(page, tx, ty);
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
    }

    // B1: a double click's second click on a grip made it hot and swallowed the gesture. The top line's midpoint is a grip.
    [Fact]
    public async Task Ctrl_double_click_pastes_a_style_on_a_lines_midpoint_grip() => await PasteOnTopLineAtAsync("paste-mid", 152005, 168022.5);

    // B1: a double click's second click on a grip made it hot and swallowed the gesture. The top line's endpoint is a grip.
    [Fact]
    public async Task Ctrl_double_click_pastes_a_style_on_a_lines_endpoint_grip() => await PasteOnTopLineAtAsync("paste-end", 152010, 168025);

    // B1: a double click's second click on a grip made it hot and swallowed the gesture. A survey point's grip is the point.
    [Fact]
    public async Task Ctrl_double_click_pastes_a_style_on_a_survey_point_and_Ctrl_Shift_copies_it()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("paste-point", PointFile());
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        var (px, py) = screen(152009, 168008);
        await CopyMiddleLineStyleAsync(page, mx, my);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        // Undo the line's own style changes, its colour's mode and then its index (two edits, #811 D5), so the paste is the
        // one undo step left to see.
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await WaitForUndoneAsync(page);
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync(new() { Timeout = Timeout });
        await canvas.DblClickAsync(new() { Position = await CanvasPositionAsync(page, px, py), Modifiers = [KeyboardModifier.Control] });
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        // Ctrl+Shift+double click on the point copies its style, and the strip says so.
        await canvas.DblClickAsync(new() { Position = await CanvasPositionAsync(page, px, py), Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift] });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Style copied from POINT");
    }

    [Fact]
    public async Task A_Ctrl_click_on_a_grip_toggles_the_shape_out_of_the_selection_and_makes_no_grip_hot()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("ctrlgrip");
        var selected = page.Locator("[data-viewer-selected]");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        // The middle line, and its start point, where its grip is (§5.53: Ctrl toggles, and never makes a grip hot).
        var (mx, my) = screen(152004, 168012);
        var (ex, ey) = screen(152000, 168010);

        await canvas.ClickAsync(new() { Position = await CanvasPositionAsync(page, mx, my) });
        await Pw.Expect(selected.First).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-grip]").First).ToBeVisibleAsync();

        await canvas.ClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, ex, ey),
            Modifiers = [KeyboardModifier.Control],
        });
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-grip][data-grip='hot']")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task A_style_gesture_shows_its_message_on_a_hidden_command_strip_which_hides_again()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("stripflash");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var shown = page.Locator("[data-viewer-command-shown]");
        await Pw.Expect(shown).ToHaveCountAsync(0);
        var (mx, my) = screen(152004, 168012);

        // Ctrl+Shift+double click, bound to Copy style, copies the middle line's style, away from its grips as the style test
        // does (D11).
        await BindStyleGesturesAsync(page);
        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, mx, my + 2),
            Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift],
        });
        await Pw.Expect(shown).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Style copied from LINE");
        // The flash takes no focus, so typing still goes where it went.
        (await page.EvaluateAsync<bool>("() => document.activeElement?.hasAttribute('data-viewer-command-input') === true")).Should().BeFalse();
        // About 4 s after the last message it hides again; the pointer is on the canvas, not on the strip.
        await Pw.Expect(shown).ToHaveCountAsync(0, new() { Timeout = 15_000 });
    }

    [Fact]
    public async Task A_planes_border_is_set_in_the_properties_panel_on_its_boundary_and_undone_with_it()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("plane-border", PlaneWithBorderFile());
        var save = page.Locator("[data-viewer-save]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        // The hatch's left edge, a unit inside its boundary polyline: a right click there picks the plane alone.
        var (hx, hy) = screen(152002, 168007);
        var field = (string name) => PropertiesField(page, name);

        // The plane on the panel (docs/mercator_style_editor_PRD.md D3): its colour is the hatch's own, its Border the
        // boundary polyline's, ByLayer. No tabs say the hatch alone is selected (the polyline would add the line's); the
        // selection's outlines are no count of shapes, as a hatch draws one per edge.
        await OpenShapePropertiesAsync(page, hx, hy);
        await Pw.Expect(page.Locator("[data-properties-tabs]")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-properties-no-border]")).ToHaveCountAsync(0);
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("2", new() { Timeout = Timeout });
        await Pw.Expect(field("BorderColorMode").Locator("select")).ToHaveValueAsync(new Regex("ByLayer"));

        // The Border goes onto the polyline, which is not selected: its mode, then its index, each an edit (D5).
        await field("BorderColorMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Index colour" });
        await field("BorderColorIndex").Locator("[data-aci='3']").ClickAsync();
        await Pw.Expect(field("BorderColorIndex").Locator("[data-color-index-chosen]")).ToHaveTextAsync("3", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);
        await OpenShapePropertiesAsync(page, hx, hy);
        await Pw.Expect(field("BorderColorIndex").Locator("[data-color-index-chosen]")).ToHaveTextAsync("3", new() { Timeout = Timeout });
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("2", new() { Timeout = Timeout });
        await ClosePropertiesAsync(page);

        // Undo takes the Border back: the index, then the mode.
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await WaitForUndoneAsync(page);
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await OpenShapePropertiesAsync(page, hx, hy);
        await Pw.Expect(field("BorderColorMode").Locator("select")).ToHaveValueAsync(new Regex("ByLayer"), new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_line_is_moved_and_copied_saved_and_undone()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("transforms");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        // The middle line (y = 168010 + (x − 152000) / 2) at x = 152004, and 3 units under it, where nothing is drawn.
        var middle = Around(screen, 152004, 168012);
        var below = Around(screen, 152004, 168009);
        (await LitPixelsAsync(page, below)).Should().Be(0, "nothing is drawn under the middle line yet");
        var entities = EntitiesOf(await IndexAsync(page, key));

        // MOVE (§5.37, M5b), noun-verb: the line picked, then its base point and a second point typed.
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
        await CommandAsync(page, "M");
        await Pw.Expect(prompt).ToContainTextAsync("Base point");
        await CommandAsync(page, "152004,168012");
        await Pw.Expect(prompt).ToContainTextAsync("Second point");
        await CommandAsync(page, "@0,-3");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await WaitForPixelsAsync(page, below, lit => lit > 0, "the moved line shows 3 units lower");
        await WaitForPixelsAsync(page, middle, lit => lit == 0, "the line left its old place");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities, "a move keeps the line, in its cell");

        // Undo puts it back. (The command line has the focus, and Ctrl+Z in a text field is the field's own.)
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await WaitForPixelsAsync(page, middle, lit => lit > 0, "the line is back after Undo");
        await WaitForPixelsAsync(page, below, lit => lit == 0, "and gone from where it was moved");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // COPY, verb-noun: "Select objects", a pick and Enter, then a copy 3 units lower, and Enter ends it.
        await CommandAsync(page, "CO");
        await Pw.Expect(prompt).ToContainTextAsync("Select objects");
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToContainTextAsync("Base point");
        await CommandAsync(page, "152004,168012");
        await CommandAsync(page, "@0,-3");
        await Pw.Expect(prompt).ToContainTextAsync("exit");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await WaitForPixelsAsync(page, below, lit => lit > 0, "the copy shows 3 units lower");
        (await LitPixelsAsync(page, middle)).Should().BeGreaterThan(0, "the source stays");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities + 1, "the copy is a new entity");

        // Opened again, both are there.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await WaitForPixelsAsync(page, below, lit => lit > 0, "the copy is drawn after the reload");
        (await LitPixelsAsync(page, middle)).Should().BeGreaterThan(0, "and the source");
    }

    [Fact]
    public async Task A_line_is_trimmed_and_another_offset_saved_and_undone()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("kernel-tools");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        var entities = EntitiesOf(await IndexAsync(page, key));
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });

        // A vertical line at x = 152008 from y = 168006 to 168022 crosses the middle line (at y = 168014) alone.
        await LineAsync(page, "152008,168006", "@0,16");
        var above = Around(screen, 152008, 168018);
        var under = Around(screen, 152008, 168010);
        await WaitForPixelsAsync(page, above, lit => lit > 0, "the new line shows above the middle line");

        // TRIM (§5.37, M5c), Quick mode: every drawn curve cuts, so the part picked above the middle line goes.
        await CommandAsync(page, "TR");
        await Pw.Expect(prompt).ToContainTextAsync("Object to trim");
        var (ax, ay) = screen(152008, 168018);
        await page.Mouse.ClickAsync((float)ax + 2, (float)ay);
        await WaitForPixelsAsync(page, above, lit => lit == 0, "the part above the middle line is trimmed");
        (await LitPixelsAsync(page, under)).Should().BeGreaterThan(0, "the part under the middle line stays");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›");

        // Undo brings the cut part back; Redo cuts it again.
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await WaitForPixelsAsync(page, above, lit => lit > 0, "the trimmed part is back after Undo");
        await page.Locator("[data-viewer-redo]").ClickAsync();
        await WaitForPixelsAsync(page, above, lit => lit == 0, "and trimmed again after Redo");

        // OFFSET: the trimmed line (x = 152008, y = 168006 to 168014), 1 unit towards x = 152006, where nothing is drawn.
        // A vertical line's offset stays inside the drawing's extents, so the reload's zoom to them frames it the same.
        var offsetAt = Around(screen, 152007, 168010);
        (await LitPixelsAsync(page, offsetAt)).Should().Be(0, "nothing is drawn where the offset goes");
        await CommandAsync(page, "O");
        await Pw.Expect(prompt).ToContainTextAsync("Offset distance");
        await CommandAsync(page, "1");
        await Pw.Expect(prompt).ToContainTextAsync("Object to offset");
        var (ux, uy) = screen(152008, 168010);
        await page.Mouse.ClickAsync((float)ux + 2, (float)uy);
        await Pw.Expect(prompt).ToContainTextAsync("Point on the side to offset to");
        await CommandAsync(page, "152006,168010");
        await Pw.Expect(prompt).ToContainTextAsync("Object to offset");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await WaitForPixelsAsync(page, offsetAt, lit => lit > 0, "the offset line shows 1 unit beside the trimmed one");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities + 2, "the trimmed line keeps its entity, and the offset is a new one");

        // Opened again, both are as saved.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await WaitForPixelsAsync(page, offsetAt, lit => lit > 0, "the offset line is drawn after the reload");
        (await LitPixelsAsync(page, under)).Should().BeGreaterThan(0, "and the trimmed line's kept part");
        (await LitPixelsAsync(page, above)).Should().Be(0, "and not its cut part");
    }

    [Fact]
    public async Task An_ellipse_and_a_spline_are_drawn_saved_and_opened_again()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("curves");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        var entities = EntitiesOf(await IndexAsync(page, key));

        // ELLIPSE (§5.37, M5d) by its axis's ends, (152003, 168016) and (152007, 168016), and the other half-axis 1:
        // between the middle line and the top one, where nothing is drawn.
        var ellipseTop = Around(screen, 152005, 168017);
        var ellipseCentre = Around(screen, 152005, 168016);
        (await LitPixelsAsync(page, ellipseTop)).Should().Be(0, "nothing is drawn where the ellipse goes");
        await CommandAsync(page, "EL");
        await Pw.Expect(prompt).ToContainTextAsync("Axis endpoint of ellipse");
        await CommandAsync(page, "152003,168016");
        await Pw.Expect(prompt).ToContainTextAsync("Other endpoint of axis");
        await CommandAsync(page, "152007,168016");
        await Pw.Expect(prompt).ToContainTextAsync("Distance to other axis");
        await CommandAsync(page, "1");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await WaitForPixelsAsync(page, ellipseTop, lit => lit > 0, "the ellipse passes through the end of its other axis");
        (await LitPixelsAsync(page, ellipseCentre)).Should().Be(0, "an ellipse, not a filled shape");

        // SPLINE through three fit points, ended with Enter: it passes through the middle one.
        var fitPoint = Around(screen, 152004, 168008);
        (await LitPixelsAsync(page, fitPoint)).Should().Be(0, "nothing is drawn where the spline goes");
        await CommandAsync(page, "SPL");
        await Pw.Expect(prompt).ToContainTextAsync("First point of spline");
        await CommandAsync(page, "152002,168006");
        await Pw.Expect(prompt).ToContainTextAsync("Next fit point");
        await CommandAsync(page, "152004,168008");
        await CommandAsync(page, "152006,168006");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await WaitForPixelsAsync(page, fitPoint, lit => lit > 0, "the spline passes through its middle fit point");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities + 2, "an ellipse and a spline");

        // Opened again from the server's cells, both are drawn.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await WaitForPixelsAsync(page, ellipseTop, lit => lit > 0, "the ellipse is drawn after the reload");
        await WaitForPixelsAsync(page, fitPoint, lit => lit > 0, "and the spline");
    }

    /// <summary>A drawing made with New on a desktop's screen, open, and its key.</summary>
    private async Task<(IPage Page, string Key)> NewDrawingAsync(string user, string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], user);
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "New");
        await page.Locator("spark-po-form input#Name").FillAsync(name);
        await page.Locator("spark-po-form button[type='submit']").ClickAsync();
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        return (page, (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!);
    }

    [Fact]
    public async Task A_drawing_made_with_New_opens_inside_the_shell_and_keeps_what_is_drawn()
    {
        // It has no content yet: the viewer imports the new-drawing template into it and opens it. It failed with "The
        // records' head is not a document" before (2026-12-03).
        var (page, key) = await NewDrawingAsync("new-drawing", "Blank");
        EntitiesOf(await IndexAsync(page, key)).Should().Be(0, "the template draws nothing");

        // Inside the shell (owner, 2026-12-03): the topbar stays, and the drawing fills the main area, without the footer.
        await Pw.Expect(page.Locator("spark-shell .spark-topbar")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("main#spark-main.spark-main-fill [data-viewer-canvas]")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-legal-links]")).ToBeHiddenAsync();

        // It is edited and saved like any drawing, and opens again with what was drawn.
        var save = page.Locator("[data-viewer-save]");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await CommandAsync(page, "L");
        await CommandAsync(page, "0,0");
        await CommandAsync(page, "10,0");
        await CommandAsync(page, "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›");
        // Undo and the unsaved count come in the same message, so a "saved" after it is the line's save.
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(1, "the line is saved");
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        EntitiesOf(await IndexAsync(page, key)).Should().Be(1, "and it is still there when the drawing opens again");
    }

    [Fact]
    public async Task The_tool_windows_run_their_tools_and_come_back_from_the_windows_menu()
    {
        var (page, key) = await NewDrawingAsync("tool-windows", "Windows");
        var save = page.Locator("[data-viewer-save]");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // On a desktop the tools stand in windows along the drawing's right edge (owner, 2026-12-03, §5.50), clear of its
        // middle, and the drawing keeps the main area's width under them.
        var navigate = page.Locator("[data-tool-window='select']");
        var draw = page.Locator("[data-tool-window='draw']");
        var modify = page.Locator("[data-tool-window='modify']");
        await Pw.Expect(navigate).ToBeVisibleAsync();
        await Pw.Expect(draw).ToBeVisibleAsync();
        await Pw.Expect(modify).ToBeVisibleAsync();
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var main = (await page.Locator("main#spark-main").BoundingBoxAsync())!;
        Math.Abs(canvas.Width - main.Width).Should().BeLessThanOrEqualTo(1, "the drawing fills the main area under the windows");
        foreach (var window in new[] { navigate, draw, modify })
        {
            var box = (await window.BoundingBoxAsync())!;
            box.X.Should().BeGreaterThan(canvas.X + canvas.Width * 0.5f, "the windows stand along the drawing's right edge, in two columns when they do not fit one");
            (box.X + box.Width).Should().BeLessThanOrEqualTo(canvas.X + canvas.Width, "and inside it");
        }

        // The Select window (the re-group, D12; docs/mercator_lasso_select_PRD.md D13): Select, Lasso, the groups toggle and
        // Quick select; the touch-only Add and Remove are hidden by a mouse's pointer. Select is armed, so it is pressed.
        var firstRow = await navigate.Locator("[data-bb-action='command'] [data-tool]").EvaluateAllAsync<string[]>(
            "(els) => els.filter((e) => e.offsetParent !== null).slice(0, 6).map((e) => e.getAttribute('data-tool'))");
        firstRow.Should().Equal("select", "lasso", "toggleGroups", "quickSelect");
        await Pw.Expect(Tool(page, "select", "select")).ToHaveAttributeAsync("aria-pressed", "true");
        await Pw.Expect(Tool(page, "select", "toggleGroups")).ToHaveAttributeAsync("aria-pressed", "true");

        // Each window is as large as its bar (§5.52): no bar scrolls, and none lost a column.
        foreach (var window in new[] { navigate, draw, modify })
        {
            var overflow = await window.EvaluateAsync<int>("(e) => Math.max(e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight)");
            overflow.Should().BeLessThanOrEqualTo(0, "the dock sizes a window to its bar");
        }
        foreach (var window in new[] { draw, modify })
        {
            // Each group stands on lines of its own, and the longest of each window has more than six buttons.
            var longest = await window.Locator("[data-bb-action='command']").EvaluateAllAsync<int>(
                "(els) => { const n = {}; for (const e of els) { const y = Math.round(e.getBoundingClientRect().top); n[y] = (n[y] ?? 0) + 1; } return Math.max(...Object.values(n)); }");
            longest.Should().Be(6, "a window opens six buttons wide");
        }

        // The toolbar stands in the dock's top tray, above the drawing and as tall as its buttons, and the status bar in
        // its bottom tray, below the drawing (owner, §5.51, §5.52).
        var toolbar = (await page.Locator("[data-bar='toolbar']").BoundingBoxAsync())!;
        var status = (await page.Locator("[data-bar='status']").BoundingBoxAsync())!;
        (toolbar.Y + toolbar.Height).Should().BeLessThanOrEqualTo(canvas.Y, "the toolbar stands above the drawing");
        status.Y.Should().BeGreaterThanOrEqualTo(canvas.Y + canvas.Height, "and the status bar below it");
        var buttons = (await page.Locator("[data-bar='toolbar'] > .pane-bar__content").BoundingBoxAsync())!;
        Math.Abs(toolbar.Height - buttons.Height).Should().BeLessThanOrEqualTo(1, "the toolbar keeps its buttons' height");
        // The toolbar toggles the windows instead of repeating their tools (owner, §5.53): one per window, pressed while open.
        await Pw.Expect(page.Locator("[data-bar='toolbar'] [data-tool-window-button='draw']")).ToHaveAttributeAsync("aria-pressed", "true");
        await Pw.Expect(page.Locator("[data-bar='toolbar'] [data-viewer-extents]")).ToHaveCountAsync(0);
        // The status bar holds the coordinates alone; the layouts' buttons and the drafting aids are toolbars of their own,
        // above it in the bottom tray (owner, §5.54).
        await Pw.Expect(page.Locator("[data-bar='status'] [data-viewer-coordinates]")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-bar='status'] [data-viewer-aid]")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-bar='aids'] [data-viewer-aid='osnap']")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-bar='layouts'] [data-viewer-layouts] button.active")).ToHaveTextAsync("Model");
        var aids = (await page.Locator("[data-bar='aids']").BoundingBoxAsync())!;
        aids.Y.Should().BeGreaterThanOrEqualTo(canvas.Y + canvas.Height, "the aids stand below the drawing");
        (aids.Y + aids.Height).Should().BeLessThanOrEqualTo(status.Y + 1, "above the status bar, the lowest row");

        // The command strip is hidden until it is wanted (owner, §5.54): the toolbar's button shows it with its field
        // focused, and a click outside it hides it again.
        var shown = page.Locator("[data-viewer-command-shown]");
        await Pw.Expect(shown).ToHaveCountAsync(0);
        await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-viewer-command-input]")).ToBeFocusedAsync();
        await page.Locator("[data-viewer-command-input]").FillAsync("lin");
        await Pw.Expect(page.Locator("[data-viewer-command-suggestions] [data-command-suggestion='line']")).ToBeVisibleAsync();
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Position = new() { X = 5, Y = canvas.Height / 2 } });
        await Pw.Expect(shown).ToHaveCountAsync(0);

        // A tool's button runs its command, as typing its name does, and shows it running until it ends.
        var line = Tool(page, "draw", "line");
        await line.ClickAsync();
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await Pw.Expect(line).ToHaveAttributeAsync("aria-pressed", "true");
        await CommandAsync(page, "0,0");
        await CommandAsync(page, "10,0");
        await CommandAsync(page, "");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        await Pw.Expect(line).Not.ToHaveAttributeAsync("aria-pressed", "true");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(1, "the line drawn from the button is saved");

        // A window's × closes the pane it shows, and the Windows menu opens it again where it stood. Draw shares its window with
        // Annotate (the re-group, D12), which stays: the window count does not change.
        var windows = page.Locator(".dock-floating");
        var drawWindow = (await windows.Filter(new() { Has = draw }).BoundingBoxAsync())!;
        await windows.Filter(new() { Has = draw }).Locator(".dock-floating__close").ClickAsync();
        await Pw.Expect(windows).ToHaveCountAsync(4);
        await Pw.Expect(draw).ToBeHiddenAsync();
        await page.Locator("[data-tool-windows]").ClickAsync();
        await page.Locator("[data-tool-window-toggle='draw']").ClickAsync();
        await Pw.Expect(windows).ToHaveCountAsync(4);
        await Pw.Expect(draw).ToBeVisibleAsync();
        var reopened = (await windows.Filter(new() { Has = draw }).BoundingBoxAsync())!;
        Math.Abs(reopened.X - drawWindow.X).Should().BeLessThanOrEqualTo(1, "the window opens again where it stood");
        Math.Abs(reopened.Y - drawWindow.Y).Should().BeLessThanOrEqualTo(1, "the window opens again where it stood");

        // The toolbar's toggle closes it and brings it back where it stood too (owner, §5.53).
        var drawToggle = page.Locator("[data-tool-window-button='draw']");
        await drawToggle.ClickAsync();
        await Pw.Expect(draw).ToBeHiddenAsync();
        await Pw.Expect(drawToggle).ToHaveAttributeAsync("aria-pressed", "false");
        await drawToggle.ClickAsync();
        await Pw.Expect(draw).ToBeVisibleAsync();
        await Pw.Expect(drawToggle).ToHaveAttributeAsync("aria-pressed", "true");
        var toggled = (await windows.Filter(new() { Has = draw }).BoundingBoxAsync())!;
        Math.Abs(toggled.X - drawWindow.X).Should().BeLessThanOrEqualTo(1, "the toggle opens it where it stood");

        // The arrangement is kept: a pane closed stays closed when the drawing opens again, until the layout is reset. A
        // tool window's × closes the pane it shows (§5.52): Organise, which shares Modify's window, stays.
        var organise = page.Locator("[data-tool-window='organise']");
        await windows.Filter(new() { Has = modify }).Locator(".dock-floating__close").ClickAsync();
        await Pw.Expect(modify).ToBeHiddenAsync();
        await Pw.Expect(organise).ToBeVisibleAsync();
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(draw).ToBeVisibleAsync();
        await Pw.Expect(windows).ToHaveCountAsync(4);
        await Pw.Expect(modify).ToBeHiddenAsync();
        await Pw.Expect(organise).ToBeVisibleAsync();
        await page.Locator("[data-tool-windows]").ClickAsync();
        await page.Locator("[data-tool-windows-reset]").ClickAsync();
        await Pw.Expect(modify).ToBeVisibleAsync();
    }

    /// <summary>An 8-pixel square of the page around a drawing point.</summary>
    private static Clip Around(Func<double, double, (double X, double Y)> screen, double x, double y)
    {
        var (sx, sy) = screen(x, y);
        return new Clip { X = (float)(sx - 4), Y = (float)(sy - 4), Width = 8, Height = 8 };
    }

    /// <summary>The entities of a drawing's index: its cells' counts together.</summary>
    private static long EntitiesOf(JsonElement index)
        => index.GetProperty("cells").EnumerateArray().Sum(cell => cell.GetProperty("entities").GetInt64());

    /// <summary>The drawing's index, as the viewer reads it.</summary>
    private static async Task<JsonElement> IndexAsync(IPage page, string key)
        => await page.EvaluateAsync<JsonElement>("""
            async (url) => {
              const response = await fetch(url);
              if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
              return response.json();
            }
            """, $"/api/mercator/drawings/{key}");

    private static long RasterVersion(JsonElement index, string raster)
        => index.GetProperty("rasters").EnumerateArray().First(r => r.GetProperty("raster").GetString() == raster).GetProperty("version").GetInt64();

    /// <summary>
    /// The most coverage a raster's colour image has within two pixels of a drawing point: its node's square
    /// (<c>owner:level:ix:iy</c>, indices offset by 2^39) at 256 pixels, rows from the top.
    /// </summary>
    private static async Task<int> RasterAlphaAsync(IPage page, string key, string generation, string raster, double x, double y)
    {
        var parts = raster.Split(':');
        var side = Math.Pow(2, int.Parse(parts[1], CultureInfo.InvariantCulture));
        var minX = double.Parse(parts[2], CultureInfo.InvariantCulture) * side - Math.Pow(2, 39);
        var maxY = (double.Parse(parts[3], CultureInfo.InvariantCulture) + 1) * side - Math.Pow(2, 39);
        var px = (int)Math.Floor((x - minX) / side * 256);
        var py = (int)Math.Floor((maxY - y) / side * 256);
        return await page.EvaluateAsync<int>("""
            async ([url, px, py]) => {
              const response = await fetch(url, { cache: 'no-store' });
              const image = await createImageBitmap(await response.blob());
              const canvas = new OffscreenCanvas(image.width, image.height);
              const context = canvas.getContext('2d');
              context.drawImage(image, 0, 0);
              const data = context.getImageData(Math.max(0, px - 2), Math.max(0, py - 2), 5, 5).data;
              let alpha = 0;
              for (let i = 3; i < data.length; i += 4) alpha = Math.max(alpha, data[i]);
              return alpha;
            }
            """, new object[] { $"/api/mercator/drawings/{key}/rasters/{generation}/{Uri.EscapeDataString(raster)}/colour", px, py });
    }

    /// <summary>
    /// The properties sidebar on Spark's own form (<c>docs/spark_client_objects_PRD.md</c>, #753): the picked line is a
    /// <c>MercatorShape</c>, its rows Spark attributes. A typed end point is committed by Enter and the length the worker
    /// derives comes back; the colour mode shows the index grid, whose swatch sets the colour; the linetype's and the
    /// lineweight's modes show their fields (<c>docs/mercator_PRD.md</c> §5.55); each is one saved edit.
    /// </summary>
    [Fact]
    public async Task The_properties_sidebar_edits_the_picked_line_through_spark_po_form()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("properties");
        var save = page.Locator("[data-viewer-save]");
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        // The middle line runs from (152000, 168010) to (152010, 168015).
        var (mx, my) = screen(152004, 168012);
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);

        // The panel from the shape's menu (§5.54): on a desktop the bars are the dock's, outside the viewer, and the
        // viewer's own Properties button is not there.
        await page.Mouse.ClickAsync((float)mx, (float)my + 2, new() { Button = MouseButton.Right });
        var menu = page.Locator("[data-viewer-shape-menu]");
        await Pw.Expect(menu).ToBeVisibleAsync();
        await menu.Locator("[data-shape-menu='properties']").ClickAsync();
        var panel = page.Locator("[data-properties-panel]");
        var field = (string name) => panel.Locator($"[data-spark-attribute='{name}']");
        await Pw.Expect(field("Type").Locator("input")).ToHaveValueAsync(new Regex("line", RegexOptions.IgnoreCase), new() { Timeout = Timeout });
        // Read-only rows show, disabled by their fieldset (Playwright counts the control inside it, not the fieldset).
        await Pw.Expect(field("Type").Locator("input")).ToBeDisabledAsync();
        // A line's rows only: no radius, and the colour's fields wait for their mode.
        await Pw.Expect(field("Radius")).ToHaveCountAsync(0);
        await Pw.Expect(field("ColorIndex")).ToHaveCountAsync(0);

        // The end point made level: the line is 10 long.
        var endY = field("EndY").Locator("input");
        await endY.FillAsync("168010");
        await endY.PressAsync("Enter");
        await Pw.Expect(field("Length").Locator("input")).ToHaveValueAsync("10", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // An index colour: the grid shows with the default, white (7), and a swatch makes the line red (1).
        await field("ColorMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Index colour" });
        var chosen = field("ColorIndex").Locator("[data-color-index-chosen]");
        await Pw.Expect(chosen).ToHaveTextAsync("7", new() { Timeout = Timeout });
        await field("ColorIndex").Locator("[data-aci='1']").ClickAsync();
        await Pw.Expect(chosen).ToHaveTextAsync("1", new() { Timeout = Timeout });
        await Pw.Expect(field("ColorIndex").Locator("[data-aci='1']")).ToHaveAttributeAsync("aria-pressed", "true");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // Back to ByLayer: the grid goes.
        await field("ColorMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "ByLayer" });
        await Pw.Expect(field("ColorIndex")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // Linetype and lineweight are a mode first, like the colour (docs/mercator_PRD.md §5.55, D72): ByLayer shows no
        // field, and Specific value shows one that never offers ByLayer or ByBlock.
        await Pw.Expect(field("LinetypeMode").Locator("select")).ToHaveValueAsync(new Regex("ByLayer"), new() { Timeout = Timeout });
        await Pw.Expect(field("Linetype")).ToHaveCountAsync(0);
        await field("LinetypeMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Specific value" });
        await Pw.Expect(field("Linetype").Locator("input")).ToHaveValueAsync("Continuous", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // A lineweight is typed in millimetres and rounds to the nearest supported one (D74). line.dxf's middle line has its
        // own, 0.35 mm (group 370 = 35), so its mode is Specific value and the field shows it: 0.32 becomes 0.3.
        var lineweight = field("Lineweight").Locator("input");
        await Pw.Expect(lineweight).ToHaveValueAsync("0.35", new() { Timeout = Timeout });
        await lineweight.FillAsync("0.32");
        await lineweight.PressAsync("Enter");
        await Pw.Expect(lineweight).ToHaveValueAsync("0.3", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // Back to ByLayer, both fields go.
        await field("LineweightMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "ByLayer" });
        await Pw.Expect(field("Lineweight")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await field("LinetypeMode").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "ByLayer" });
        await Pw.Expect(field("Linetype")).ToHaveCountAsync(0, new() { Timeout = Timeout });
    }

    /// <summary>The pixels of a clip of the page brighter than the canvas's background (#1e1e1e).</summary>
    /// <summary>
    /// The shape clipboard (#761 M5c, <c>docs/mercator_shortcuts_PRD.md</c> §4.6): copy, paste and cut, through the browser's
    /// own Ctrl+C, Ctrl+V and Ctrl+X, which raise the events the page listens to. The key dispatcher leaves those three keys
    /// to the events (<c>isNativeClipboardKey</c>); a rebound key runs the same commands through the dispatcher, which a test
    /// below covers.
    /// </summary>
    private static async Task SelectMiddleLineAsync(IPage page, Func<double, double, (double X, double Y)> screen)
    {
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        await page.Mouse.ClickAsync((float)mx, (float)my + 2);
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
    }

    [Fact]
    public async Task A_copied_line_is_pasted_offset_in_its_own_drawing_and_at_the_same_coordinates_in_another()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("clipboard");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var lines = page.Locator("[data-viewer-command-lines]");
        var entities = EntitiesOf(await IndexAsync(page, key));

        // Copy needs no lease and says how many shapes it took.
        await SelectMiddleLineAsync(page, screen);
        await page.Keyboard.PressAsync("Control+c");
        await Pw.Expect(lines).ToContainTextAsync("1 shape copied");

        // Pasting into the drawing the shape came from moves it a step (D10): a new shape, which becomes the selection.
        await page.Keyboard.PressAsync("Control+v");
        await Pw.Expect(lines).ToContainTextAsync("1 shape pasted");
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities + 1, "the paste is one saved command");

        // One undo takes the paste back.
        await page.Keyboard.PressAsync("Control+z");
        await WaitForUndoneAsync(page);
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities);

        // Another drawing (the same file): the paste keeps the coordinates, and the clipboard survived the page change.
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var second = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        second.Should().NotBe(key);
        var before = EntitiesOf(await IndexAsync(page, second));
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Position = new() { X = 5, Y = 5 } });
        await page.Keyboard.PressAsync("Control+v");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("1 shape pasted");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, second)).Should().Be(before + 1);
    }

    [Fact]
    public async Task A_cut_line_is_erased_in_one_command_and_comes_back_with_one_undo()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("clipboard-cut");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var entities = EntitiesOf(await IndexAsync(page, key));

        await SelectMiddleLineAsync(page, screen);
        await page.Keyboard.PressAsync("Control+x");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("1 shape cut");
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(0);
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities - 1);

        await page.Keyboard.PressAsync("Control+z");
        await WaitForUndoneAsync(page);
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities, "one undo restores the cut shape");
    }

    /// <summary>
    /// Waits until the worker has done an Undo: Redo is enabled. The page learns of the undo and of the save it starts from the
    /// same answer (<c>edited</c>), so a wait for "saved" before it can pass on the previous command's save
    /// (CI run 47515732118: the index was read before the undo's save, and still lacked the cut line).
    /// </summary>
    private static async Task WaitForUndoneAsync(IPage page)
    {
        await Pw.Expect(page.Locator("[data-viewer-redo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
    }

    /// <summary>
    /// Saves the caller's keyboard settings the way the settings page does (PUT /api/mercator/settings), tells the open editor
    /// on its channel, and waits until the canvas shows them (its <c>data-keymap</c> stamp, preset and number of changes).
    /// </summary>
    private static async Task SaveKeymapAsync(IPage page, string preset, string changesJson)
    {
        await page.EvaluateAsync("""
            async ([preset, changes]) => {
              const cookie = document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='));
              const token = cookie === undefined ? null : decodeURIComponent(cookie.slice('XSRF-TOKEN='.length));
              const response = await fetch('/api/mercator/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) },
                body: JSON.stringify({ shortcutPreset: preset, shortcutChanges: JSON.parse(changes) }),
              });
              if (!response.ok) throw new Error('settings ' + response.status);
              new BroadcastChannel('mercator-settings').postMessage('saved');
            }
            """, new object[] { preset, changesJson });
        var count = JsonDocument.Parse(changesJson).RootElement.GetArrayLength();
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-keymap", $"{preset}:{count}", new() { Timeout = Timeout });
    }

    /// <summary>
    /// Ctrl+double click is Paste style and Ctrl+Shift+double click is Copy style: today's gestures of §5.54, which are no
    /// defaults since #761 (§4.4), bound by the user. The default Ctrl+Shift gesture, Take current properties, is removed.
    /// </summary>
    private static Task BindStyleGesturesAsync(IPage page) => SaveKeymapAsync(page, "pythagoras", """
        [
          {"command":"takeCurrentProperties","kind":"gesture","op":"remove","value":"Mod+Shift+DoubleClick"},
          {"command":"copyStyle","kind":"gesture","op":"add","value":"Mod+Shift+DoubleClick"},
          {"command":"pasteStyle","kind":"gesture","op":"add","value":"Mod+DoubleClick"}
        ]
        """);

    /// <summary>The lit pixels around a drawing point: whether the view shows a line there (the view's scale, as a test sees it).</summary>
    private static async Task<int> LitAroundAsync(IPage page, (double X, double Y) at) =>
        await LitPixelsAsync(page, new Clip { X = (float)at.X - 4, Y = (float)at.Y - 4, Width = 8, Height = 8 });

    [Fact]
    public async Task Ctrl_H_switches_to_Pan_and_again_back_to_Select_and_does_nothing_while_a_command_runs()
    {
        var (page, canvas, _) = await OpenLineDrawingAsync("pan-key");
        var select = Tool(page, "select", "select");
        var pan = Tool(page, "navigate", "pan");
        // Pan is in the View window, a tab of the stack that opens on Select (the re-group, D12).
        var viewTab = page.Locator(".dock-tab[data-pane='navigate']");
        var selectTab = page.Locator(".dock-tab[data-pane='select']");
        await Pw.Expect(select).ToHaveAttributeAsync("aria-pressed", "true");

        // Pythagoras' Ctrl+H (D3); a second press goes back (D4).
        await page.Keyboard.PressAsync("Control+h");
        await viewTab.ClickAsync();
        await Pw.Expect(pan).ToHaveAttributeAsync("aria-pressed", "true");
        await selectTab.ClickAsync();
        await page.Keyboard.PressAsync("Control+h");
        await Pw.Expect(select).ToHaveAttributeAsync("aria-pressed", "true");

        // While LINE prompts, the key never cancels it.
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Position = new() { X = 5, Y = canvas.Height / 2 } });
        await page.Keyboard.TypeAsync("L");
        await page.Keyboard.PressAsync("Enter");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await page.Keyboard.PressAsync("Control+h");
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
    }

    [Fact]
    public async Task Ctrl_1_dispatched_as_the_AZERTY_key_ampersand_opens_the_properties_panel()
    {
        var (page, _, _) = await OpenLineDrawingAsync("azerty");
        // The digit row of a Belgian keyboard types & without Shift: key '&', code Digit1 (B2, D14).
        await page.EvaluateAsync("() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '&', code: 'Digit1', ctrlKey: true, bubbles: true, cancelable: true }))");
        await Pw.Expect(page.Locator("[data-properties-note], [data-properties-panel]").First).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task Ctrl_Shift_K_opens_the_palette_on_the_Pythagoras_preset()
    {
        var (page, _, _) = await OpenLineDrawingAsync("palette-key");
        await page.Keyboard.PressAsync("Control+Shift+K");
        await Pw.Expect(page.Locator("[data-palette-search]")).ToBeFocusedAsync(new() { Timeout = Timeout });
        // The palette shows each command's first key from the live keymap (D22).
        await page.Locator("[data-palette-search]").FillAsync("pan");
        await Pw.Expect(page.Locator("[data-palette-command='pan'] [data-palette-key]")).ToHaveTextAsync("Ctrl+H", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_bare_minus_zooms_to_the_extents_when_idle_and_types_into_a_field()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("minus");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        // The top line's start, a corner of the extents: on screen after zoom extents, off screen after zooming in three times.
        var corner = screen(152000, 168020);
        (await LitAroundAsync(page, corner)).Should().NotBe(0, "the corner is on screen after zoom extents");
        await page.Keyboard.PressAsync(">");
        await page.Keyboard.PressAsync(">");
        await page.Keyboard.PressAsync(">");
        await WaitForPixelsAsync(page, new Clip { X = (float)corner.X - 4, Y = (float)corner.Y - 4, Width = 8, Height = 8 }, lit => lit == 0, "the view zoomed in");

        // Bare punctuation acts while idle (D9): Pythagoras' - is zoom extents.
        await page.Keyboard.PressAsync("-");
        await WaitForPixelsAsync(page, new Clip { X = (float)corner.X - 4, Y = (float)corner.Y - 4, Width = 8, Height = 8 }, lit => lit > 0, "zoom extents brought the corner back");

        // In a field it types.
        await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        var input = page.Locator("[data-viewer-command-input]");
        await Pw.Expect(input).ToBeFocusedAsync(new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("-");
        await Pw.Expect(input).ToHaveValueAsync("-");
    }

    [Fact]
    public async Task An_alias_the_user_added_runs_from_the_command_line()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("own-alias");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        await SaveKeymapAsync(page, "pythagoras", """[{"command":"zoomExtents","kind":"alias","op":"add","value":"VUL"}]""");
        var corner = screen(152000, 168020);
        await page.Keyboard.PressAsync(">");
        await page.Keyboard.PressAsync(">");
        await page.Keyboard.PressAsync(">");
        await WaitForPixelsAsync(page, new Clip { X = (float)corner.X - 4, Y = (float)corner.Y - 4, Width = 8, Height = 8 }, lit => lit == 0, "the view zoomed in");
        await CommandAsync(page, "vul");
        await WaitForPixelsAsync(page, new Clip { X = (float)corner.X - 4, Y = (float)corner.Y - 4, Width = 8, Height = 8 }, lit => lit > 0, "VUL, the user's own alias, zoomed to the extents");
    }

    [Fact]
    public async Task A_rebound_key_pastes_through_the_dispatcher_after_the_browsers_own_Ctrl_C_copied()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("clipboard-rebound");
        var key = (await page.Locator("[data-drawing]").GetAttributeAsync("data-drawing"))!;
        var save = page.Locator("[data-viewer-save]");
        var entities = EntitiesOf(await IndexAsync(page, key));
        // Ctrl+B is no browser event: it pastes only because the keymap says so (D2).
        await SaveKeymapAsync(page, "pythagoras", """[{"command":"clipboardPaste","kind":"key","op":"add","value":"Mod+B"}]""");

        await SelectMiddleLineAsync(page, screen);
        await page.Keyboard.PressAsync("Control+c");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("1 shape copied");
        await page.Keyboard.PressAsync("Control+b");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("1 shape pasted");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        EntitiesOf(await IndexAsync(page, key)).Should().Be(entities + 1, "one paste, not two: the key and the browser's event must not both act");
    }

    [Fact]
    public async Task Ctrl_Shift_double_click_takes_the_current_properties_and_Shift_double_click_applies_them_on_grips()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("current-properties");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        var (tx, ty) = screen(152004, 168022);
        // Both lines' midpoints are grips (§5.53).
        var middleMid = screen(152005, 168012.5);
        var topMid = screen(152005, 168022.5);
        await SetIndexColorAsync(page, mx, my);

        // Ctrl+Shift+double click on the middle line's midpoint grip: the default gesture (§4.4).
        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, middleMid.X, middleMid.Y),
            Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift],
        });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Current properties taken from LINE");
        // The selection is as it was before the gesture (D28): the properties panel's right click had selected the middle line,
        // and the gesture's two Ctrl clicks toggled it out and in again.
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(0);

        // Shift+double click on the top line's midpoint grip applies them, and leaves nothing selected.
        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, topMid.X, topMid.Y),
            Modifiers = [KeyboardModifier.Shift],
        });
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(0);
        await OpenShapePropertiesAsync(page, tx, ty);
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task Ctrl_Shift_double_click_takes_the_current_properties_from_a_survey_point()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("current-point", PointFile());
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (px, py) = screen(152009, 168008);
        await canvas.DblClickAsync(new() { Position = await CanvasPositionAsync(page, px, py), Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift] });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Current properties taken from POINT");
    }

    [Fact]
    public async Task A_line_drawn_after_Ctrl_Shift_double_click_takes_the_current_properties()
    {
        // The user's current style (#761 §4.4): taken from a shape, it is what new shapes get; the drawing's header is untouched.
        var (page, _, screen) = await OpenLineDrawingAsync("current-new-shapes");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (mx, my) = screen(152004, 168012);
        await SetIndexColorAsync(page, mx, my);
        await page.Keyboard.PressAsync("Escape");
        // Away from the middle line's grips.
        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, mx, my + 2),
            Modifiers = [KeyboardModifier.Control, KeyboardModifier.Shift],
        });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Current properties taken from LINE");
        await page.Keyboard.PressAsync("Escape");

        // A new line in the gap between the middle and the top line, typed in.
        await LineAsync(page, "152001,168016", "@2,0");
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var (nx, ny) = screen(152002, 168016);
        await OpenShapePropertiesAsync(page, nx, ny);
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_rebound_Alt_double_click_pastes_a_style_after_Ctrl_Shift_C_copied_it()
    {
        var (page, _, screen) = await OpenLineDrawingAsync("alt-gesture");
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        await SaveKeymapAsync(page, "pythagoras", """[{"command":"pasteStyle","kind":"gesture","op":"add","value":"Alt+DoubleClick"}]""");
        var (mx, my) = screen(152004, 168012);
        var (tx, ty) = screen(152004, 168022);
        await SetIndexColorAsync(page, mx, my);

        // The middle line is still the selection; Pythagoras' Ctrl+Shift+C copies its style.
        await page.Keyboard.PressAsync("Control+Shift+C");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Style copied from LINE");

        await canvas.DblClickAsync(new()
        {
            Position = await CanvasPositionAsync(page, tx, ty + 2),
            Modifiers = [KeyboardModifier.Alt],
        });
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await OpenShapePropertiesAsync(page, tx, ty);
        await Pw.Expect(ChosenColorIndex(page)).ToHaveTextAsync("1", new() { Timeout = Timeout });
    }

    private static async Task<int> LitPixelsAsync(IPage page, Clip clip)
    {
        var png = await page.ScreenshotAsync(new() { Clip = clip });
        return await page.EvaluateAsync<int>("""
            async (base64) => {
              const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
              const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
              const canvas = new OffscreenCanvas(image.width, image.height);
              const context = canvas.getContext('2d');
              context.drawImage(image, 0, 0);
              const data = context.getImageData(0, 0, image.width, image.height).data;
              let lit = 0;
              for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 3 * 30 + 90) lit++;
              return lit;
            }
            """, Convert.ToBase64String(png));
    }

    /// <summary>Waits until the clip's lit pixels meet the condition: the frame after an edit draws it.</summary>
    private static async Task WaitForPixelsAsync(IPage page, Clip clip, Func<int, bool> condition, string because)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        int lit;
        while (!condition(lit = await LitPixelsAsync(page, clip)) && DateTime.UtcNow < deadline) await page.WaitForTimeoutAsync(100);
        condition(lit).Should().BeTrue("{0}: {1} lit pixels", because, lit);
    }
}

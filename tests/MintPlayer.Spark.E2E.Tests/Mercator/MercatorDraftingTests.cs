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
    /// line.dxf, uploaded and open on a desktop's screen; and where a drawing point is on the screen. Its lines run from
    /// (152000, 168000 + 10k) by (10, 5): zoom extents puts (152005, 168012.5) at the canvas's centre (see
    /// MercatorViewerTests).
    /// </summary>
    private async Task<(IPage Page, LocatorBoundingBoxResult Canvas, Func<double, double, (double X, double Y)> Screen)> OpenLineDrawingAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-status='ready']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();
        // An edit needs the lease (§5.36): with it, the saves' status shows.
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / canvas.Width, 25.0 / canvas.Height) * 1.05;
        return (page, canvas, (x, y) =>
            (canvas.X + canvas.Width / 2.0 + (x - 152005) / unitsPerPixel, canvas.Y + canvas.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
    }

    /// <summary>Types a line into the command line and presses Enter.</summary>
    private static async Task CommandAsync(IPage page, string text)
    {
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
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
        await page.Keyboard.PressAsync("Control+k");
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
        await Pw.Expect(second.Locator("[data-viewer-status='ready']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(second.Locator("[data-viewer-lease='elsewhere']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(second.Locator("[data-viewer-draw]")).ToBeDisabledAsync();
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
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(ManyLinesFile(6000));
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-status='ready']")).ToBeVisibleAsync(new() { Timeout = Timeout });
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

    /// <summary>The pixels of a clip of the page brighter than the canvas's background (#1e1e1e).</summary>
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

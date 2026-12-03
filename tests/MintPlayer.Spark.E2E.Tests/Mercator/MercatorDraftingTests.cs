using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Mercator's drafting end to end (<c>docs/mercator_PRD.md</c> §5.33, §5.34, Stage 2): a command typed into the command
/// line draws into the edit layer (M1), which the canvas shows and the object snaps find; Undo and Redo take it away and
/// back; the palette (Ctrl+K) runs a command by its name.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorDraftingTests : MercatorBrowserTest
{
    public MercatorDraftingTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    [Fact]
    public async Task A_line_typed_into_the_command_line_shows_snaps_and_goes_with_undo()
    {
        var device = Devices["desktop"];
        var page = await SignedInPageAsync(device, "drafting");
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-status='ready']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();

        // line.dxf's lines run from (152000, 168000 + 10k) by (10, 5): zoom extents puts (152005, 168012.5) at the
        // canvas's centre (see MercatorViewerTests). A vertical line at x = 152008 from y = 168006 to 168022 crosses the
        // middle one and stays 2 units (60 pixels) from every other line's points.
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / canvas.Width, 25.0 / canvas.Height) * 1.05;
        (double X, double Y) Screen(double x, double y) =>
            (canvas.X + canvas.Width / 2.0 + (x - 152005) / unitsPerPixel, canvas.Y + canvas.Height / 2.0 - (y - 168012.5) / unitsPerPixel);
        var start = Screen(152008, 168006);
        var end = Screen(152008, 168022);
        // A strip around the line where nothing else is drawn: between the middle line and the top one.
        var strip = new Clip
        {
            X = (float)(start.X - 4),
            Y = (float)Screen(0, 168020).Y,
            Width = 8,
            Height = (float)(Screen(0, 168016).Y - Screen(0, 168020).Y),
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

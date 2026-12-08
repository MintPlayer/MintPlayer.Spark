using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Mercator's viewer end to end (<c>docs/mercator_PRD.md</c> §6, Stage 1), at a desktop's, a tablet's and a phone's size:
/// a drawing uploaded from the list is imported in the browser, opens in the WebGL viewer, fits the screen, and measures
/// at its object snaps, with a mouse or with a finger's long press and the loupe (§5.29). And the opt-in report of a file
/// that did not open right (§5.28).
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorViewerTests : MercatorBrowserTest
{
    public MercatorViewerTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    [Theory]
    [InlineData("desktop")]
    [InlineData("tablet")]
    [InlineData("phone")]
    public async Task A_drawing_uploaded_from_the_list_opens_fits_the_screen_and_measures_at_its_snaps(string name)
    {
        var device = Devices[name];
        var page = await SignedInPageAsync(device, $"viewer-{name}");

        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());

        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);

        // It fits the screen: no sideways scrolling, and every control of the toolbar (in the dock's top tray, §5.52) is
        // on screen: the toolbar wraps on a narrow screen.
        (await page.EvaluateAsync<int>("() => document.documentElement.scrollWidth - window.innerWidth")).Should().BeLessThanOrEqualTo(0);
        var offscreen = await page.EvaluateAsync<string[]>("""
            () => [...document.querySelectorAll("[data-bar='toolbar'] > .pane-bar__content > *")]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                return r.width > 0 && (r.right > window.innerWidth + 0.5 || r.left < -0.5);
              })
              .map((e) => [...e.attributes].map((a) => a.name).find((n) => n.startsWith('data-viewer')) ?? e.tagName.toLowerCase())
            """);
        offscreen.Should().BeEmpty("the toolbar's controls are all on a {0} pixel wide screen", device.Width);
        // Inside the shell (§5.49): the canvas fills its main area, beside the menu where the screen keeps one open (from
        // md, a tablet's 820 px) and the whole width where the menu is a drawer (a phone).
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var main = (await page.Locator("main#spark-main").BoundingBoxAsync())!;
        Math.Abs(canvas.Width - main.Width).Should().BeLessThanOrEqualTo(1, "the canvas is as wide as the shell's main area");
        if (name == "phone") Math.Abs(canvas.Width - device.Width).Should().BeLessThanOrEqualTo(1, "a phone's menu is a drawer");

        // A tablet and a phone open with Select in front of the tabs below the drawing (lasso PRD D9, the re-group's map), and not Draw.
        if (name != "desktop")
        {
            await Pw.Expect(page.Locator("[data-tool-window='select']")).ToBeVisibleAsync();
            await Pw.Expect(page.Locator("[data-tool-window='draw']")).ToBeHiddenAsync();
        }

        // The Measure window's distance tool (§5.53): a tab of the window it shares with Navigate on a desktop, and of the
        // windows docked below the drawing on a tablet and a phone. The toolbar no longer repeats it.
        await page.Locator(".dock-tab[data-pane='measure']").ClickAsync();
        var distanceTool = page.Locator("[data-tool-window='measure'] [data-tool='measureDistance']");
        await distanceTool.ClickAsync();
        await Pw.Expect(distanceTool).ToHaveAttributeAsync("aria-pressed", "true");
        // Measured again: on a phone the Measure tab's palette is shorter than Draw's, so the canvas grew as it came to
        // the front (327 to 342 pixels at 390 by 844), and the viewer fitted the drawing to it again (its opening fit holds
        // until the canvas is first pressed).
        canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;

        // line.dxf holds three parallel lines, each 10 by 5 units, 10 apart: from (152000, 168000), (152000, 168010) and
        // (152000, 168020), a box of 10 by 25. Zoom extents fits it with 5 % to spare (FIT_MARGIN), its centre at the
        // canvas's centre, which is the middle line's midpoint. That line's start is half its 10 by 5 units from there.
        // (The bottom line's start is under the bottom bar on some screens.)
        var unitsPerPixel = Math.Max(10.0 / canvas.Width, 25.0 / canvas.Height) * 1.05;
        var centre = (X: canvas.X + canvas.Width / 2.0, Y: canvas.Y + canvas.Height / 2.0);
        var start = (X: centre.X - 5 / unitsPerPixel, Y: centre.Y + 2.5 / unitsPerPixel);
        await PlaceAsync(page, device, start, firstAim: true);
        await PlaceAsync(page, device, centre, firstAim: false);

        // From the middle line's start to its midpoint: half of √(10² + 5²).
        await Pw.Expect(page.Locator("[data-viewer-readout] [data-readout='distance']")).ToContainTextAsync("5.590 m", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_file_that_did_not_open_right_is_sent_only_with_consent_and_only_the_administrator_downloads_it()
    {
        var device = Devices["desktop"];
        var page = await SignedInPageAsync(device, "reporter");

        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "ReportFile");
        var dialog = page.Locator(".spark-file-task");
        await Pw.Expect(dialog).ToBeVisibleAsync(new() { Timeout = Timeout });
        // No file can be chosen before the consent is given.
        await Pw.Expect(dialog.Locator("input[type='file']")).ToHaveCountAsync(0);
        await page.Locator("#spark-file-task-note").FillAsync("The hatches are missing.");
        await page.Locator(".spark-file-task-consent input[type='checkbox']").CheckAsync();
        await dialog.Locator("input[type='file']").SetInputFilesAsync(LineFile());
        await Pw.Expect(page.GetByText("Thank you: the file was sent.").First).ToBeVisibleAsync(new() { Timeout = Timeout });

        var admin = await NewPageAsync(device);
        await BrowserSignIn.SignInAsync(admin, Fixture.Host.AppUrl, Fixture.Host.AdminEmailAddress, Fixture.Host.AdminPass);
        await admin.GotoAsync("/query/file-reports");
        var link = admin.Locator("a[data-spark-download-link]").First;
        await Pw.Expect(link).ToBeVisibleAsync(new() { Timeout = Timeout });
        var href = (await link.GetAttributeAsync("href"))!;

        var download = await admin.APIRequest.GetAsync(href);
        download.Status.Should().Be(200, "the administrator downloads the file");
        (await download.BodyAsync()).Should().Equal(MercatorTestHost.LineDrawing());
        (await page.APIRequest.GetAsync(href)).Status.Should().Be(404, "the reporter does not download it back");
    }

    /// <summary>
    /// Places a measuring point at an object snap. A mouse hovers there until the snap's marker shows, then clicks. A
    /// finger is held there, which aims (§5.29): the loupe shows the line under it and the coordinates follow it, the
    /// marker shows, and lifting the finger places the point.
    /// </summary>
    private static async Task PlaceAsync(IPage page, Device device, (double X, double Y) at, bool firstAim)
    {
        var marker = page.Locator("[data-viewer-measure-overlay] [data-snap]");
        if (!device.Touch)
        {
            await page.Mouse.MoveAsync((float)at.X, (float)at.Y);
            await Pw.Expect(marker).ToBeVisibleAsync(new() { Timeout = Timeout });
            await page.Mouse.DownAsync();
            await page.Mouse.UpAsync();
            return;
        }

        // CDP's touch events, as Playwright's touchscreen sends them, but held: Playwright only taps.
        var cdp = await page.Context.NewCDPSessionAsync(page);
        await TouchAsync(cdp, "touchStart", at);
        var loupe = page.Locator("[data-viewer-loupe]");
        await Pw.Expect(loupe).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(marker).ToBeVisibleAsync(new() { Timeout = Timeout });
        if (firstAim)
        {
            await Pw.Expect(page.Locator("[data-viewer-coordinates] [data-coordinate]").First).ToBeVisibleAsync();
            // The loupe copied the WebGL canvas: the middle line (true colour 0x0A7898, blue on the grey background) runs
            // from the crosshair to its top right.
            await page.WaitForFunctionAsync("""
                () => {
                  const loupe = document.querySelector('[data-viewer-loupe]');
                  const data = loupe.getContext('2d').getImageData(0, 0, loupe.width, loupe.height).data;
                  let blue = 0;
                  for (let i = 0; i < data.length; i += 4) if (data[i + 2] - data[i] > 60) blue++;
                  return blue > 20;
                }
                """, null, new() { Timeout = Timeout });
        }
        await TouchAsync(cdp, "touchEnd", null);
        await Pw.Expect(loupe).ToBeHiddenAsync();
        await cdp.DetachAsync();
    }

    private static Task TouchAsync(ICDPSession cdp, string type, (double X, double Y)? at) =>
        cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object>
        {
            ["type"] = type,
            ["touchPoints"] = at is { } p
                ? new object[] { new Dictionary<string, object> { ["x"] = p.X, ["y"] = p.Y } }
                : Array.Empty<object>(),
        });
}

using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A circuit simulated end to end (<c>docs/mercator_simulation_PRD.md</c>): a supply and a voltmeter drawn on the sheet of a design, the
/// ground that the check misses added from its list (D23), the run with the voltage of every net, the meter's reading in a window of its
/// own (D36) whose function is fixed while it runs (D4), another voltage while it runs (D14), and an edit that ends the run.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbSimulationTests : MercatorBrowserTest
{
    public MercatorPcbSimulationTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static Task AskingAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static async Task RunAsync(IPage page, string command, params string[] answers)
    {
        await CommandAsync(page, command);
        await AnswerAsync(page, answers);
    }

    private static async Task AnswerAsync(IPage page, params string[] answers)
    {
        foreach (var answer in answers)
        {
            await AskingAsync(page);
            await CommandAsync(page, answer);
        }
        await IdleAsync(page);
    }

    [Fact]
    public async Task A_circuit_is_drawn_checked_run_and_measured()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-simulation")).Page;
        // Three resistors in a ring: R1 (1k) between C and A, R2 (2k) between A and B, R3 (3k) between B and C.
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await WaitForViewerAsync(page);

        // 5 V between B and C, and a voltmeter from A to C. A wire that ends on another one is joined to it;
        // one that crosses it is not joined.
        await RunAsync(page, "SUPPLY", "10.16,30.48", "");
        await RunAsync(page, "WIRE", "10.16,25.4", "10.16,12.7", "20.32,12.7", "");
        await RunAsync(page, "WIRE", "10.16,35.56", "63.5,35.56", "63.5,25.4", "");
        await RunAsync(page, "MULTIMETER", "38.1,43.18", "");
        await RunAsync(page, "WIRE", "33.02,43.18", "33.02,25.4", "");
        await RunAsync(page, "WIRE", "43.18,43.18", "43.18,12.7", "");
        await SavedAsync(page);

        // D22, D23: without a ground it does not run, and the list says so and offers one.
        await CommandAsync(page, "SIMULATE");
        var window = page.Locator("[data-simulation-panel]");
        await Pw.Expect(window.Locator("[data-simulation-blocked]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-simulation-problem='app.simNoGround']")).ToHaveCountAsync(1);
        await window.Locator("[data-simulation-act='ground']").ClickAsync();
        await AnswerAsync(page, "", "", "10.16,12.7", "");
        await Pw.Expect(window.Locator("[data-simulation-blocked]")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // The run: every net has its voltage, A a third of the supply's.
        await window.Locator("[data-simulation-run]").ClickAsync();
        await Pw.Expect(window).ToHaveAttributeAsync("data-simulation-phase", "running", new() { Timeout = Timeout });
        var nets = window.Locator("[data-simulation-nets]");
        // `Has` looks inside the details, so its locator starts at the page and not at the window.
        await window.Locator("details", new() { Has = page.Locator("[data-simulation-nets]") }).Locator("summary").ClickAsync();
        await Pw.Expect(nets.Locator("[data-simulation-net='A'] td")).ToHaveTextAsync("1.667 V", new() { Timeout = Timeout });

        // D36, D4: each instrument in a window of its own, the meter's with its reading and a function that is fixed now.
        await CommandAsync(page, "selectAll");
        await CommandAsync(page, "OPENINSTRUMENT");
        var meter = page.Locator("[data-instrument-panel='XMM1']");
        var supply = page.Locator("[data-instrument-panel='VS1']");
        await Pw.Expect(meter.Locator("[data-instrument-reading]")).ToHaveTextAsync("1.667 V", new() { Timeout = Timeout });
        await Pw.Expect(meter.Locator("[data-instrument-setting='function'] select")).ToBeDisabledAsync();

        // D14: another voltage goes into the run, as an edit of the design.
        var volt = supply.Locator("[data-instrument-setting='volt']");
        await volt.FillAsync("9V");
        await volt.PressAsync("Tab");
        await Pw.Expect(meter.Locator("[data-instrument-reading]")).ToHaveTextAsync("3.000 V", new() { Timeout = Timeout });
        await Pw.Expect(window).ToHaveAttributeAsync("data-simulation-phase", "running");
        await SavedAsync(page);

        // Another circuit ends it, and it can be run again. The instruments' windows go first: on a small screen they stand over the other.
        foreach (var name in new[] { "XMM1", "VS1" })
        {
            await page.Locator($"[role='dialog'][aria-label='{name}'] button[aria-label^='Close']").First.ClickAsync();
            await Pw.Expect(page.Locator($"[data-instrument-panel='{name}']")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        }
        await RunAsync(page, "SUPPLY", "10.16,60.96", "");
        await Pw.Expect(window.Locator("[data-simulation-changed]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(window).ToHaveAttributeAsync("data-simulation-phase", "idle");
        await window.Locator("[data-simulation-again]").ClickAsync();
        await Pw.Expect(window).ToHaveAttributeAsync("data-simulation-phase", "running", new() { Timeout = Timeout });
    }

    /// <summary>A finger that goes down on a point of the drawing and lifts after a while; the hold's time counts from the browser's own event.</summary>
    private static async Task TouchAsync(IPage page, float x, float y, int milliseconds)
    {
        var cdp = await page.Context.NewCDPSessionAsync(page);
        await cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object>
        {
            ["type"] = "touchStart",
            ["touchPoints"] = new object[] { new Dictionary<string, object> { ["x"] = x, ["y"] = y } },
        });
        await page.WaitForTimeoutAsync(milliseconds);
        await cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object> { ["type"] = "touchEnd", ["touchPoints"] = Array.Empty<object>() });
    }

    /// <summary>Where a point of the sheet shows on the page, from what the coordinates' strip says of two places.</summary>
    private static async Task<(float X, float Y)> ScreenOfAsync(IPage page, double x, double y)
    {
        var box = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        async Task<(double X, double Y)> At(float left, float top)
        {
            await page.Mouse.MoveAsync(left + 5, top + 5);
            await page.Mouse.MoveAsync(left, top);
            // The strip follows with the next frame.
            await page.WaitForTimeoutAsync(300);
            async Task<double> Read(string axis)
            {
                var cell = page.Locator($"[data-coordinate='{axis}']");
                await Pw.Expect(cell).ToHaveTextAsync(new Regex(@"\d"), new() { Timeout = Timeout });
                return double.Parse(Regex.Match(await cell.InnerTextAsync(), @"-?\d+(\.\d+)?").Value, CultureInfo.InvariantCulture);
            }
            return (await Read("X"), await Read("Y"));
        }
        var (left, top, right, bottom) = (box.X + box.Width * 0.4f, box.Y + box.Height * 0.4f, box.X + box.Width * 0.6f, box.Y + box.Height * 0.6f);
        var (from, to) = (await At(left, top), await At(right, bottom));
        return ((float)(left + (x - from.X) / (to.X - from.X) * (right - left)), (float)(top + (y - from.Y) / (to.Y - from.Y) * (bottom - top)));
    }

    /// <summary>D36 on a phone (S8, the owner's): two taps on an instrument, or a finger held on it, open its window. The hand is armed, as
    /// it is on a phone: with Select, a hold opens the instrument's menu, which has the window too.</summary>
    [Fact]
    public async Task A_finger_opens_an_instruments_window_with_two_taps_and_with_a_hold()
    {
        var page = (await SignInNewUserAsync(Devices["tablet"], "pcb-simulation-touch")).Page;
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await WaitForViewerAsync(page);
        await RunAsync(page, "MULTIMETER", "38.1,43.18", "");
        await RunAsync(page, "MULTIMETER", "63.5,43.18", "");
        await SavedAsync(page);
        // The hand, by its command: on a tablet the tools are a tab behind another.
        await CommandAsync(page, "P");
        await Pw.Expect(Tool(page, "pan").First).ToHaveAttributeAsync("aria-pressed", "true", new() { Timeout = Timeout });
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var (x, y) = await ScreenOfAsync(page, 38.1, 43.18);
        var meter = page.Locator("[data-instrument-panel='XMM1']");

        // The circuit is read a moment after the edit, so the first taps may come too soon.
        for (var i = 0; i < 20 && await meter.CountAsync() == 0; i++)
        {
            await page.Touchscreen.TapAsync(x, y);
            await page.Touchscreen.TapAsync(x, y);
            await page.WaitForTimeoutAsync(1000);
        }
        await Pw.Expect(meter).ToBeVisibleAsync(new() { Timeout = Timeout });

        // The window took room of the drawing, so the other meter is looked up now.
        (x, y) = await ScreenOfAsync(page, 63.5, 43.18);
        await TouchAsync(page, x, y, 900);
        await Pw.Expect(page.Locator("[data-instrument-panel='XMM2']")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }
}

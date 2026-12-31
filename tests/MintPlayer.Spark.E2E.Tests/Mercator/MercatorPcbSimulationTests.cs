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
}

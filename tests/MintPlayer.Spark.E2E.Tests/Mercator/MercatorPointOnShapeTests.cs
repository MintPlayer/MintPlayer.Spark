using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A point on a shape, placed by its distances (<c>docs/mercator_point_on_shape_PRD.md</c>, M7): the panel at the cursor,
/// held by a click on a plain spot, typed in its boxes and placed by Enter, in PERP's owner sequence (D9) and in the other
/// commands. line.dxf's lines run from (152000, 168000 + 10k) by (10, 5), k = 0..2, so the middle line is 11.180 long.
/// Only <c>endpoint</c> and <c>nearest</c> run as object snaps, so a click on a plain spot is a <c>nearest</c> and the
/// midpoint (152005) is no snap near the clicks.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPointOnShapeTests : MercatorBrowserTest
{
    public MercatorPointOnShapeTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private const string MiddleLength = "11.180";

    /// <summary>
    /// line.dxf open on a screen, the running snaps set (the browser's <c>mercator.drafting</c>, read when the viewer opens):
    /// the end points and the nearest point. <paramref name="confirm"/> is D6's switch.
    /// </summary>
    private async Task<(IPage Page, Func<double, double, (double X, double Y)> Screen)> OpenAsync(string name, string device = "desktop", bool confirm = true)
    {
        var page = await SignedInPageAsync(Devices[device], name);
        // The app's origin first: a page that has not navigated (about:blank) has no localStorage to write to.
        await page.GotoAsync("/query/my-drawings");
        var drafting = $$"""{"kinds":["endpoint","nearest"],"osnap":true,"confirm":{{(confirm ? "true" : "false")}}}""";
        await page.EvaluateAsync("(json) => localStorage.setItem('mercator.drafting', json)", drafting);
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        var canvas = page.Locator("[data-viewer-canvas]");
        await Pw.Expect(canvas).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var box = (await canvas.BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        return (page, (x, y) => (box.X + box.Width / 2.0 + (x - 152005) / unitsPerPixel, box.Y + box.Height / 2.0 - (y - 168012.5) / unitsPerPixel));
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

    /// <summary>A command started, and each line typed once its prompt is up (not the idle "›").</summary>
    private static async Task RunAsync(IPage page, string command, params string[] lines)
    {
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, command);
        foreach (var line in lines)
        {
            await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
            await CommandAsync(page, line);
        }
    }

    private static Task ClickAtAsync(IPage page, (double X, double Y) at) => page.Mouse.ClickAsync((float)at.X, (float)at.Y);

    private static ILocator Panel(IPage page, string state) => page.Locator($"[data-viewer-panel='{state}']");

    private static ILocator Box(IPage page, string field) => page.Locator($"[data-viewer-panel-field='{field}']");

    [Fact]
    public async Task A_perpendicular_is_started_from_a_point_held_on_another_line_at_a_typed_distance()
    {
        // The owner's sequence (D9), 2026-12-08, replacing #778's test that tested nothing. line.dxf's three lines are
        // parallel, and a point on a line parallel to P lies at one distance from it, so D would be disabled: X is drawn
        // across them first, upright at x = 152007 from 168000 to 168025.
        var (page, screen) = await OpenAsync("perp");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await RunAsync(page, "LINE", "152007,168000", "@0,25", "");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await RunAsync(page, "PERP");

        // 1. The base line P is clicked: the top line. The bottom one lies under the command line at the canvas's foot.
        await ClickAtAsync(page, screen(152003, 168021.5));
        await Pw.Expect(prompt).ToContainTextAsync("Start point", new() { Timeout = Timeout });

        // 2. A click on X holds the point there, and asks for its distances: D, to P, is focused first, and X's two
        //    distances, to its ends, beside it.
        await ClickAtAsync(page, screen(152007, 168008));
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await Pw.Expect(Box(page, "perpendicular")).ToBeFocusedAsync();
        await Pw.Expect(Box(page, "near")).ToBeEnabledAsync();
        await Pw.Expect(Box(page, "far")).ToBeEnabledAsync();

        // 3. D typed: the point moves along X to 10 from P, and X's distances follow.
        await Box(page, "perpendicular").FillAsync("10");
        await Pw.Expect(Box(page, "near")).ToHaveValueAsync("12.320");
        await Pw.Expect(Box(page, "far")).ToHaveValueAsync("12.680");

        // The panel stands clear of the tool windows over the drawing (D20): a window would hide it, as an edge would.
        var panelBox = (await Panel(page, "held").BoundingBoxAsync())!;
        foreach (var window in await page.Locator(".dock-floating").AllAsync())
        {
            var w = (await window.BoundingBoxAsync())!;
            var overlaps = panelBox.X < w.X + w.Width && w.X < panelBox.X + panelBox.Width && panelBox.Y < w.Y + w.Height && w.Y < panelBox.Y + panelBox.Height;
            overlaps.Should().BeFalse("a tool window over the drawing would hide the panel");
        }

        // Or the last distance typed (the owner: "the user enters either the first or last distance value"): 5 from X's
        // top end, 20 from its foot.
        await Box(page, "far").FillAsync("5");
        await Pw.Expect(Box(page, "near")).ToHaveValueAsync("20.000");

        // Enter places the start; the new line's end follows the mouse with its preview.
        await Box(page, "far").PressAsync("Enter");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(prompt).ToContainTextAsync("End point");
        await page.Mouse.MoveAsync((float)screen(152008, 168004).X, (float)screen(152008, 168004).Y, new() { Steps = 4 });
        await Pw.Expect(page.Locator("[data-viewer-preview]").First).ToBeVisibleAsync();
    }

    [Fact]
    public async Task SC1_a_point_on_a_line_is_typed_as_a_distance_from_its_end_and_Escape_lets_it_go_before_it_ends_the_command()
    {
        var (page, screen) = await OpenAsync("sc1");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await RunAsync(page, "PO");
        var spot = screen(152003, 168011.5);
        await page.Mouse.MoveAsync((float)spot.X, (float)spot.Y);

        // Hovering, the panel shows the distances live, and holds nothing.
        await Pw.Expect(Panel(page, "hover")).ToBeVisibleAsync();
        await Pw.Expect(Box(page, "near")).ToHaveValueAsync(new Regex(@"^3\.[3-4]\d\d$"));
        await Pw.Expect(page.Locator("[data-viewer-panel-leg='a']")).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-viewer-panel-leg-label='a']")).ToContainTextAsync("A 3.");

        // A click holds the point and focuses A (the nearer end), its text selected.
        await ClickAtAsync(page, spot);
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-viewer-panel-held]")).ToHaveCountAsync(1);
        await Pw.Expect(Box(page, "near")).ToBeFocusedAsync();

        // Escape lets the point go and the command still runs; a second Escape ends it.
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(prompt).Not.ToHaveTextAsync("›");

        // Held again, A typed: B follows, and Enter places the point.
        await ClickAtAsync(page, spot);
        await Pw.Expect(Box(page, "near")).ToBeFocusedAsync();
        await Box(page, "near").FillAsync("5");
        await Pw.Expect(Box(page, "far")).ToHaveValueAsync("6.180");
        await Box(page, "near").PressAsync("Enter");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
    }

    [Fact]
    public async Task SC8_a_lines_end_on_another_line_is_typed_as_the_new_lines_length_L()
    {
        var (page, screen) = await OpenAsync("sc8");
        await RunAsync(page, "L", "152003,168016");
        await ClickAtAsync(page, screen(152006, 168013));
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();

        // L is the third box, enabled where the request has a last point; a LINE does not split.
        await Pw.Expect(Box(page, "length")).ToBeEnabledAsync();
        await Pw.Expect(page.Locator("[data-viewer-panel-letter='length']")).ToHaveTextAsync("L");
        await Pw.Expect(page.Locator("[data-viewer-panel-split]")).ToHaveCountAsync(0);
        await Box(page, "length").FillAsync("5");
        await Pw.Expect(Box(page, "length")).Not.ToHaveAttributeAsync("aria-invalid", "true");
        await Box(page, "length").PressAsync("Enter");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
    }

    [Fact]
    public async Task SC11_a_point_on_a_circle_between_its_nearest_crossings()
    {
        var (page, screen) = await OpenAsync("sc11");
        // A circle round the middle line's midpoint: the line crosses it twice.
        await RunAsync(page, "C", "152005,168012.5", "2");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await RunAsync(page, "PO");
        await ClickAtAsync(page, screen(152005 + 1.414, 168012.5 + 1.414));
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await Pw.Expect(Box(page, "near")).ToBeEnabledAsync();
        await Pw.Expect(Box(page, "far")).ToBeEnabledAsync();
        await Pw.Expect(Box(page, "near")).ToBeFocusedAsync();
    }

    [Fact]
    public async Task SC19_POINT_splits_the_shape_with_Ctrl_Enter_and_offers_Split()
    {
        var (page, screen) = await OpenAsync("sc19");
        await RunAsync(page, "PO");
        await ClickAtAsync(page, screen(152003, 168011.5));
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-viewer-panel-split]")).ToBeVisibleAsync();
        await Box(page, "near").PressAsync("Control+Enter");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
    }

    [Fact]
    public async Task SC21_a_grip_moved_the_two_click_way_waits_for_a_distance_along_a_line()
    {
        var (page, screen) = await OpenAsync("sc21");
        // The bottom line selected, its start grip clicked hot, then a plain spot on the middle line.
        await ClickAtAsync(page, screen(152003, 168001.5));
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-viewer-grip]").First).ToBeVisibleAsync();
        await ClickAtAsync(page, screen(152000, 168000));
        await Pw.Expect(page.Locator("[data-viewer-grip][data-grip='hot']")).ToHaveCountAsync(1);
        await ClickAtAsync(page, screen(152003, 168011.5));
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await Pw.Expect(Box(page, "near")).ToBeFocusedAsync();
        await Box(page, "near").FillAsync("4");
        await Box(page, "near").PressAsync("Enter");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task SC22_a_well_known_point_is_placed_at_once_and_so_is_a_plain_spot_with_the_switch_off()
    {
        var (page, screen) = await OpenAsync("sc22");
        await RunAsync(page, "PO");
        // The middle line's end point: no panel waits.
        await ClickAtAsync(page, screen(152010, 168015));
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await page.Keyboard.PressAsync("Escape");

        // SC23, "Confirm a point on a shape" off (D6): a click on a plain spot places at once too.
        var (off, offScreen) = await OpenAsync("sc23", confirm: false);
        await RunAsync(off, "PO");
        await ClickAtAsync(off, offScreen(152003, 168011.5));
        await Pw.Expect(off.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(Panel(off, "held")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task On_a_phone_a_tap_previews_a_tap_on_the_marker_holds_and_the_panel_keeps_clear_of_Enter()
    {
        var (page, screen) = await OpenAsync("sc18", device: "phone");
        await RunAsync(page, "PO");
        var spot = screen(152004, 168012);

        // Point's options (its number, code and height) stand beside each other, and leave the drawing free for the tap.
        // Until the command prompts, the list still holds the commands that match what was typed.
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        var options = (await page.Locator("[data-viewer-command-suggestions]").BoundingBoxAsync())!;
        options.Height.Should().BeLessThan(60, "the options take one row");

        // A tap that snaps to a shape previews: a marker, the values, nothing held.
        await page.Touchscreen.TapAsync((float)spot.X, (float)spot.Y);
        var marker = page.Locator("[data-viewer-tap-preview]");
        await Pw.Expect(marker).ToHaveCountAsync(1);
        await Pw.Expect(Panel(page, "hover")).ToBeVisibleAsync();
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);

        // The panel stays on the canvas, clear of the command line's ↵.
        var panel = (await Panel(page, "hover").BoundingBoxAsync())!;
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        var enter = (await page.Locator("[data-viewer-command-enter]").BoundingBoxAsync())!;
        (panel.X >= canvas.X && panel.X + panel.Width <= canvas.X + canvas.Width).Should().BeTrue("the panel is on the canvas, across");
        (panel.Y + panel.Height <= enter.Y).Should().BeTrue("the panel stays above the ↵ button");

        // A tap on the marker is the click: the point is held, A focused, and a typed distance moves it.
        await page.Touchscreen.TapAsync((float)spot.X, (float)spot.Y);
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await Pw.Expect(Box(page, "near")).ToBeFocusedAsync();
        await Box(page, "near").FillAsync("5");
        await Pw.Expect(Box(page, "far")).ToHaveValueAsync("6.180");
        await Box(page, "near").PressAsync("Enter");
        await Pw.Expect(Panel(page, "held")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();

        // A preview that is left alone goes after 3 seconds.
        await page.Touchscreen.TapAsync((float)screen(152008, 168014).X, (float)screen(152008, 168014).Y);
        await Pw.Expect(marker).ToHaveCountAsync(1);
        await Pw.Expect(marker).ToHaveCountAsync(0, new() { Timeout = 6_000 });
    }

    /// <summary>
    /// A tap's mouse down comes after its touch, and the canvas took the focus with it. Usually the box is focused later
    /// still, but on a slow run it was focused first and lost it: a phone closes its keyboard then. Here the page draws at
    /// once after the touch, so the mouse down is always the later one.
    /// </summary>
    [Fact]
    public async Task On_a_phone_the_box_keeps_the_focus_when_the_taps_mouse_down_comes_after_it()
    {
        var (page, screen) = await OpenAsync("tap-focus", device: "phone");
        await RunAsync(page, "PO");
        var spot = screen(152004, 168012);
        await page.Touchscreen.TapAsync((float)spot.X, (float)spot.Y);
        await Pw.Expect(page.Locator("[data-viewer-tap-preview]")).ToHaveCountAsync(1);
        await page.EvaluateAsync("""
            () => {
              const frame = window.requestAnimationFrame.bind(window);
              const later = window.setTimeout.bind(window);
              let atOnce = false;
              window.requestAnimationFrame = (run) => atOnce ? (queueMicrotask(() => run(performance.now())), 0) : frame(run);
              window.setTimeout = (run, ms, ...args) => atOnce && !ms ? (queueMicrotask(() => run(...args)), 0) : later(run, ms, ...args);
              document.addEventListener('pointerup', () => (atOnce = true), { capture: true, once: true });
              document.addEventListener('mousedown', () => {
                atOnce = false;
                window.focusedBefore = document.activeElement?.getAttribute('data-viewer-panel-field') ?? 'no box';
              }, { capture: true, once: true });
            }
            """);

        await page.Touchscreen.TapAsync((float)spot.X, (float)spot.Y);
        await Pw.Expect(Panel(page, "held")).ToBeVisibleAsync();
        await page.WaitForFunctionAsync("() => window.focusedBefore !== undefined");
        (await page.EvaluateAsync<string>("() => window.focusedBefore")).Should().Be("near", "the box had the focus before the mouse down");
        await Pw.Expect(Box(page, "near")).ToBeFocusedAsync();
        await page.Keyboard.TypeAsync("5");
        await Pw.Expect(Box(page, "far")).ToHaveValueAsync("6.180");
    }
}

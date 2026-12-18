using System.Diagnostics;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A user's own tool windows (<c>docs/mercator_tool_customization_PRD.md</c>): changed in the windows themselves, saved by
/// themselves, the same on another computer, and never at the cost of the drawing or of what a failed load hides.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorToolWindowsTests : MercatorBrowserTest
{
    public MercatorToolWindowsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>line.dxf, uploaded by a new user and open with the lease.</summary>
    private async Task<SignedIn> OpenDrawingAsync(string name, string device = "desktop")
    {
        var user = await SignInNewUserAsync(Devices[device], name);
        await user.Page.GotoAsync("/query/my-drawings");
        await UploadAsync(user.Page, LineFile());
        await user.Page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(user.Page);
        await Pw.Expect(user.Page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        return user;
    }

    private static ILocator Window(IPage page, string window) => page.Locator($"[data-tool-window='{window}']");

    /// <summary>A tool's button in a window that is being customized.</summary>
    private static ILocator Movable(IPage page, string window, string tool) =>
        Window(page, window).Locator($"[data-bb-action='button-menu']:has([data-tool='{tool}'])");

    /// <summary>
    /// Waits until the tools a window shows, in order, satisfy <paramref name="expected"/>. A change is drawn after the key or
    /// the click that made it has returned, so one read can still find the order from before it.
    /// </summary>
    private static async Task ExpectToolsAsync(IPage page, string window, Func<string[], bool> expected, string because)
    {
        var icons = Window(page, window).Locator("[data-bb-action='command'] [data-tool], [data-bb-action='button-menu'] [data-tool]");
        var clock = Stopwatch.StartNew();
        while (true)
        {
            var tools = await icons.EvaluateAllAsync<string[]>("(icons) => icons.map((icon) => icon.getAttribute('data-tool'))");
            if (expected(tools)) return;
            if (clock.ElapsedMilliseconds > Timeout) throw new Xunit.Sdk.XunitException($"{because}, but {window} shows {string.Join(' ', tools)}");
            await Task.Delay(50);
        }
    }

    /// <summary>The same, for tools that stand one after another in a window.</summary>
    private static Task ExpectRunAsync(IPage page, string window, params string[] run) =>
        ExpectToolsAsync(
            page,
            window,
            tools => Enumerable.Range(0, Math.Max(0, tools.Length - run.Length + 1)).Any(i => tools.Skip(i).Take(run.Length).SequenceEqual(run)),
            $"{window} holds {string.Join(' ', run)}, in that order");

    private static async Task CustomizeAsync(IPage page)
    {
        await ClickInTopBarAsync(page, "[data-tool-windows]");
        // A phone's top bar holds the menu three times, as its buttons.
        await page.Locator("[data-tool-windows-customize]").Filter(new() { Visible = true }).ClickAsync();
        await Pw.Expect(Window(page, "customize")).ToBeVisibleAsync();
    }

    /// <summary>
    /// The AutoCAD set, taken at once while nothing is changed: Draw at the left of the drawing and Modify at the right (command UI
    /// PRD D12). Every tool stands in one window in the other sets.
    /// </summary>
    private static async Task UseAutocadAsync(IPage page)
    {
        await page.Locator("[data-tool-set='autocad'] label").ClickAsync();
        await Pw.Expect(Movable(page, "modify", "trim")).ToBeVisibleAsync();
        await page.Locator("[data-tool-set-offer-no]").ClickAsync();
    }

    /// <summary>The settings of the user as another version of the app left them.</summary>
    private static Task PutSettingsAsync(IPage page, string settingsJson) => page.EvaluateAsync("""
        async (settings) => {
          const cookie = document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='));
          const token = cookie === undefined ? null : decodeURIComponent(cookie.slice('XSRF-TOKEN='.length));
          const response = await fetch('/api/mercator/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { 'X-XSRF-TOKEN': token }) },
            body: settings,
          });
          if (!response.ok) throw new Error('settings ' + response.status + ' ' + (await response.text()));
        }
        """, settingsJson);

    /// <summary>A finger held on a button, through CDP: Playwright's touchscreen only taps.</summary>
    private static async Task HoldAsync(IPage page, ILocator button)
    {
        var box = (await button.BoundingBoxAsync())!;
        var cdp = await page.Context.NewCDPSessionAsync(page);
        await cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object>
        {
            ["type"] = "touchStart",
            ["touchPoints"] = new object[] { new Dictionary<string, object> { ["x"] = box.X + box.Width / 2, ["y"] = box.Y + box.Height / 2 } },
        });
        // The bar takes half a second for a hold.
        await Task.Delay(800);
        await cdp.SendAsync("Input.dispatchTouchEvent", new Dictionary<string, object>
        {
            ["type"] = "touchEnd",
            ["touchPoints"] = Array.Empty<object>(),
        });
    }

    /// <summary>A window of the user's own. Its name is asked at once; without one typed it keeps the name it got.</summary>
    private static async Task NewWindowAsync(IPage page, string? name = null)
    {
        await page.Locator("[data-customize-new]").ClickAsync();
        await Pw.Expect(page.Locator("[data-customize-name]")).ToBeFocusedAsync();
        if (name is not null) await page.Keyboard.TypeAsync(name);
        await page.Keyboard.PressAsync("Enter");
        await Pw.Expect(page.Locator("[data-customize-name]")).ToHaveCountAsync(0);
    }

    /// <summary>The item of the open menu with exactly this text.</summary>
    private static async Task ChooseAsync(IPage page, string text) =>
        await page.Locator(".button-bar-panel [role='menuitem']").Filter(new() { HasTextRegex = new Regex($@"^\s*{Regex.Escape(text)}\s*$") }).ClickAsync();

    /// <summary>The settings the server holds, once they satisfy <paramref name="done"/>: a change is saved a second later (D19).</summary>
    private static async Task<string> StoredAsync(IPage page, Func<string, bool> done, string because)
    {
        var clock = Stopwatch.StartNew();
        while (true)
        {
            var stored = await page.EvaluateAsync<string>("async () => JSON.stringify(await (await fetch('/api/mercator/settings')).json())");
            if (done(stored)) return stored;
            if (clock.ElapsedMilliseconds > Timeout) throw new Xunit.Sdk.XunitException($"{because}, but the server holds {stored}");
            await Task.Delay(200);
        }
    }

    [Fact]
    public async Task A_user_changes_their_tool_windows_and_finds_them_on_another_computer_too()
    {
        var user = await OpenDrawingAsync("own-tools");
        var page = user.Page;
        await CustomizeAsync(page);
        await UseAutocadAsync(page);

        // Every window is customized at once, and no tool runs from it (D17). A tool is taken away through its menu (SC4).
        await Pw.Expect(page.Locator("[data-tool-window] [data-bb-action='command']:visible")).ToHaveCountAsync(0);
        await Movable(page, "modify", "break").ClickAsync();
        await ChooseAsync(page, "Remove");
        await Pw.Expect(Movable(page, "modify", "break")).ToHaveCountAsync(0);

        // Another one is dragged into Draw, behind Line (SC5), across the drawing.
        await Movable(page, "modify", "move").ScrollIntoViewIfNeededAsync();
        await Movable(page, "draw", "polyline").ScrollIntoViewIfNeededAsync();
        var from = (await Movable(page, "modify", "move").BoundingBoxAsync())!;
        var to = (await Movable(page, "draw", "polyline").BoundingBoxAsync())!;
        await page.Mouse.MoveAsync(from.X + from.Width / 2, from.Y + from.Height / 2);
        await page.Mouse.DownAsync();
        await page.Mouse.MoveAsync(from.X + from.Width, from.Y + from.Height, new() { Steps = 4 });
        await page.Mouse.MoveAsync(to.X + 4, to.Y + to.Height / 2, new() { Steps = 12 });
        await page.Mouse.UpAsync();
        await Pw.Expect(Movable(page, "draw", "move")).ToBeVisibleAsync();
        await ExpectRunAsync(page, "draw", "line", "move", "polyline");

        // A window of their own, named at once, with Line in it, which stays in Draw too (SC6, SC7, D25). What is typed in
        // "Add a tool" filters the list, and never reaches the command line (SC18).
        await NewWindowAsync(page, "Daily");
        var toggle = page.Locator("[data-tool-window-button^='u-']");
        await Pw.Expect(toggle).ToHaveAttributeAsync("aria-label", "Daily");
        var own = (await toggle.GetAttributeAsync("data-tool-window-button"))!;
        await Window(page, own).Locator("[data-bb-action='add-command']").ClickAsync();
        await Pw.Expect(page.Locator("[data-bb-action='filter']")).ToBeFocusedAsync();
        await page.Keyboard.TypeAsync("line (l");
        await page.Locator(".button-bar-panel [data-bb-action='add']").First.ClickAsync();
        await Pw.Expect(Movable(page, own, "line")).ToBeVisibleAsync();
        await Pw.Expect(Movable(page, "draw", "line")).ToBeVisibleAsync();
        await Pw.Expect(page.Locator("[data-viewer-command-input]")).ToHaveValueAsync("");

        // Done in one window ends it in all of them (SC10).
        await Window(page, "draw").Locator("[data-bb-action='done']").ClickAsync();
        await Pw.Expect(Window(page, "customize")).ToBeHiddenAsync();
        await Pw.Expect(page.Locator(".button-bar-customize:visible")).ToHaveCountAsync(0);
        await StoredAsync(page, stored => stored.Contains("cmd:break") && stored.Contains("Daily"), "the changes are saved by themselves");

        // The tool that went has kept its alias (SC4).
        await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await page.Locator("[data-viewer-command-input]").FillAsync("BR");
        await page.Locator("[data-viewer-command-input]").PressAsync("Enter");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›");
        await page.Keyboard.PressAsync("Escape");

        // Another computer has no arrangement yet, and has all of it (SC19).
        var other = await NewPageAsync(Devices["desktop"]);
        await BrowserSignIn.SignInAsync(other, Fixture.Host.AppUrl, user.Email, user.Password);
        await other.GotoAsync(page.Url);
        await WaitForViewerAsync(other);
        await Pw.Expect(Window(other, own)).ToBeVisibleAsync(new() { Timeout = Timeout });
        await ExpectToolsAsync(other, own, tools => tools is ["line"], "the user's own window holds Line alone");
        await ExpectRunAsync(other, "draw", "line", "move", "polyline");
        await ExpectToolsAsync(other, "modify", tools => tools.Contains("copy") && !tools.Contains("break") && !tools.Contains("move"), "Break and Move left Modify");

        // Reset puts one window back, after a question (SC9): a tool that was moved away returns with it.
        await CustomizeAsync(other);
        await Window(other, "modify").Locator("[data-bb-action='reset']").ClickAsync();
        await Window(other, "modify").Locator("[data-bb-action='confirm-reset']").Or(other.Locator(".button-bar-panel [data-bb-action='confirm-reset']")).ClickAsync();
        await Pw.Expect(Movable(other, "modify", "break")).ToBeVisibleAsync();
        await Pw.Expect(Movable(other, "modify", "move")).ToBeVisibleAsync();
        await Pw.Expect(Movable(other, "draw", "move")).ToHaveCountAsync(0);
        await Pw.Expect(Movable(other, own, "line")).ToBeVisibleAsync();

        // A window with tools asks before it goes (SC8).
        await other.Locator("[data-customize-window='modify'] [data-customize-remove]").ClickAsync();
        await other.Locator("[data-customize-remove-confirm]").ClickAsync();
        await Pw.Expect(other.Locator("[data-tool-window-button='modify']")).ToHaveCountAsync(0);

        // Reset all puts everything back, and the first computer follows (SC9, SC23).
        await other.Locator("[data-customize-reset-all]").ClickAsync();
        await other.Locator("[data-tool-set-confirm]").ClickAsync();
        await Pw.Expect(other.Locator("[data-tool-window-button^='u-']")).ToHaveCountAsync(0);
        await Pw.Expect(other.Locator("[data-tool-window-button='modify']")).ToHaveCountAsync(1);
        await StoredAsync(other, stored => stored.Contains("\"toolChanges\":[]"), "nothing is left of the changes");
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(Tool(page, "break", "modify")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-tool-window-button^='u-']")).ToHaveCountAsync(0);
    }

    /// <summary>
    /// D16: Delete on a focused button erased the selected shapes, and letters went to the command line. It removes the
    /// button now.
    /// </summary>
    [Fact]
    public async Task While_customizing_the_keys_belong_to_the_window_and_not_to_the_drawing()
    {
        var page = (await OpenDrawingAsync("tool-keys")).Page;
        var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Position = new() { X = canvas.Width / 2, Y = canvas.Height / 2 } });
        var selected = page.Locator("[data-viewer-selected]");
        await Pw.Expect(selected).ToHaveCountAsync(1);
        await CustomizeAsync(page);

        var scale = Movable(page, "draw", "scale");
        await scale.FocusAsync();
        foreach (var key in new[] { "l", "Control+z", "Control+Shift+k" })
        {
            await page.Keyboard.PressAsync(key);
            await Pw.Expect(scale).ToBeFocusedAsync();
        }
        await Pw.Expect(selected).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();
        await Pw.Expect(page.Locator("[data-viewer-command-input]")).ToHaveValueAsync("");
        await Pw.Expect(page.Locator("[data-palette-search]")).ToHaveCountAsync(0);

        // Delete and Backspace remove the focused button and go on to the next one; the selected shape stays.
        var mirror = Movable(page, "draw", "mirror");
        await ExpectRunAsync(page, "draw", "move", "copy", "rotate", "mirror", "scale");
        await Movable(page, "draw", "copy").FocusAsync();
        await page.Keyboard.PressAsync("Delete");
        await ExpectRunAsync(page, "draw", "move", "rotate", "mirror", "scale");
        await Pw.Expect(Movable(page, "draw", "rotate")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Backspace");
        await ExpectRunAsync(page, "draw", "move", "mirror", "scale");
        await Pw.Expect(mirror).ToBeFocusedAsync();
        await Pw.Expect(selected).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeDisabledAsync();

        // Without a mouse (SC16): Alt and an arrow move it within its group, and its menu into another one.
        await page.Keyboard.PressAsync("Alt+ArrowRight");
        await ExpectRunAsync(page, "draw", "move", "scale", "mirror");
        await Pw.Expect(mirror).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Enter");
        var target = page.Locator(".button-bar-panel [role='menuitem']").Filter(new() { HasTextRegex = new Regex(@"^\s*Move to Draw\s*$") });
        await Pw.Expect(target).ToBeVisibleAsync();
        await target.FocusAsync();
        await page.Keyboard.PressAsync("Enter");
        await ExpectRunAsync(page, "draw", "mirror", "move", "scale");
        await Pw.Expect(selected).ToHaveCountAsync(1);

        // Done gives the keys back to the drawing.
        await page.Locator("[data-customize-done]").ClickAsync();
        await Pw.Expect(Window(page, "customize")).ToBeHiddenAsync();
        await page.Keyboard.PressAsync("Delete");
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
    }

    [Fact]
    public async Task A_tool_set_replaces_the_changes_after_a_question_and_offers_its_keys()
    {
        var page = (await OpenDrawingAsync("tool-set")).Page;
        await CustomizeAsync(page);

        // Nothing is changed, so AutoCAD's set is taken at once (SC2), and its keys are offered (D24).
        await page.Locator("[data-tool-set='autocad'] label").ClickAsync();
        await Pw.Expect(Movable(page, "modify", "connectTrim")).ToHaveCountAsync(0);
        await Pw.Expect(Movable(page, "modify", "trim")).ToBeVisibleAsync();
        // Modify comes as wide as Draw, which keeps its six buttons a row: a window the dock had no place for got a third of the screen.
        var (draw, modify) = ((await Window(page, "draw").BoundingBoxAsync())!, (await Window(page, "modify").BoundingBoxAsync())!);
        Math.Abs(draw.Width - modify.Width).Should().BeLessThanOrEqualTo(2, "both hold six buttons a row");
        await page.Locator("[data-tool-set-offer-yes]").ClickAsync();
        await StoredAsync(page, stored => stored.Contains("\"toolPreset\":\"autocad\"") && stored.Contains("\"shortcutPreset\":\"autocad\""), "the set and its keys are saved");

        // With a change, another set asks first (SC3). Cancel keeps it.
        await Movable(page, "modify", "trim").ClickAsync();
        await ChooseAsync(page, "Remove");
        await page.Locator("[data-tool-set='pythagoras'] label").ClickAsync();
        await page.Locator("[data-tool-set-cancel]").ClickAsync();
        await Pw.Expect(page.Locator("[data-tool-set='autocad'] input")).ToBeCheckedAsync();
        await Pw.Expect(Movable(page, "modify", "trim")).ToHaveCountAsync(0);
        await Pw.Expect(Movable(page, "modify", "extend")).ToBeVisibleAsync();
        await page.Locator("[data-tool-set='pythagoras'] label").ClickAsync();
        await page.Locator("[data-tool-set-confirm]").ClickAsync();
        // The dock keeps a window that left the set on the page, hidden.
        await Pw.Expect(Window(page, "modify")).ToBeHiddenAsync();
        await Pw.Expect(Movable(page, "draw", "extend")).ToHaveCountAsync(0);
        await Pw.Expect(Movable(page, "draw", "connectTrim")).ToBeVisibleAsync();

        // The keyboard's presets leave a window of the user's own alone, and offer nothing while there is one (SC3a).
        await page.Locator("[data-tool-set-offer-no]").ClickAsync();
        await NewWindowAsync(page);
        await page.Locator("[data-customize-done]").ClickAsync();
        await StoredAsync(page, stored => stored.Contains("My tools"), "the new window is saved");
        await page.GotoAsync("/account/shortcuts");
        await page.Locator("[data-shortcuts-reset-pythagoras]").ClickAsync();
        await page.Locator("[data-shortcuts-reset-confirm]").ClickAsync();
        await Pw.Expect(page.Locator("[data-shortcuts-saved]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-shortcuts-tool-offer]")).ToHaveCountAsync(0);
        await StoredAsync(page, stored => stored.Contains("\"shortcutPreset\":\"pythagoras\"") && stored.Contains("My tools"), "the window is still there");
    }

    [Fact]
    public async Task On_a_phone_the_tools_are_customized_below_the_drawing()
    {
        var page = (await OpenDrawingAsync("tool-phone", "phone")).Page;

        // What the top bar has no room for opens right under it and in full: the dock, which clips its bars, cuts nothing off (D64).
        var nav = (await page.Locator("[data-bar='toolbar'] bs-priority-nav").BoundingBoxAsync())!;
        var rest = page.Locator("[data-bar='toolbar'] .priority-nav-overflow");
        await page.Locator("[data-bar='toolbar'] .priority-nav-more-toggle").TapAsync();
        await Pw.Expect(rest).ToBeVisibleAsync();
        var panel = (await rest.BoundingBoxAsync())!;
        panel.Y.Should().BeGreaterThanOrEqualTo(nav.Y + nav.Height);
        panel.X.Should().BeGreaterThanOrEqualTo(0);
        (panel.X + panel.Width).Should().BeLessThanOrEqualTo(390);
        (panel.Y + panel.Height).Should().BeLessThanOrEqualTo(844);
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(rest).ToBeHiddenAsync();

        // A window is one row there, and what doesn't fit stands under More (D22).
        await Pw.Expect(Tool(page, "pan")).ToBeVisibleAsync();
        await Window(page, "draw").Locator("[data-bb-action='more']").TapAsync();
        await page.Locator(".button-bar-panel [data-tool='fillet']").TapAsync();
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›");
        await page.Keyboard.PressAsync("Escape");

        // A finger held on a tool lists its variants, and a tap runs one: no hover and no right click (command UI PRD D9, SC6).
        await HoldAsync(page, Tool(page, "select"));
        await Pw.Expect(FlyoutTool(page, "lasso")).ToBeVisibleAsync();
        await FlyoutTool(page, "lasso").TapAsync();
        await Pw.Expect(FlyoutTool(page, "lasso")).ToHaveCountAsync(0);
        // The button shows that one of its variants is in use, not its own tool.
        await Pw.Expect(Tool(page, "select")).ToHaveAttributeAsync("aria-pressed", "mixed");
        // A tap on the button itself runs its first tool, as ever.
        await Tool(page, "select").TapAsync();
        await Pw.Expect(Tool(page, "select")).ToHaveAttributeAsync("aria-pressed", "true");

        // Customizing leaves the drawing in sight (D17), and a tool goes to another window without a drag (SC15).
        await CustomizeAsync(page);
        (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!.Height.Should().BeGreaterThan(40);
        await NewWindowAsync(page, "Daily");
        var own = (await page.Locator("[data-customize-window^='u-']").GetAttributeAsync("data-customize-window"))!;
        await page.Locator(".dock-tab[data-pane='draw']").TapAsync();
        await Movable(page, "draw", "move").TapAsync();
        await ChooseAsync(page, "Move to Tools (Daily)");
        await Pw.Expect(Movable(page, "draw", "move")).ToHaveCountAsync(0);
        await page.Locator($".dock-tab[data-pane='{own}']").TapAsync();
        await Window(page, own).Locator("[data-bb-action='done']").TapAsync();
        await Pw.Expect(Tool(page, "move", own)).ToBeVisibleAsync();
        (await page.EvaluateAsync<int>("() => document.documentElement.scrollWidth - window.innerWidth")).Should().BeLessThanOrEqualTo(0);
    }

    /// <summary>
    /// Command UI PRD D9, SC4 and SC7: a click runs a tool's first variant, whatever was chosen last, and a right click, or Arrow down
    /// on the button, lists them.
    /// </summary>
    [Fact]
    public async Task A_click_runs_a_tool_and_a_right_click_or_Arrow_down_lists_its_variants()
    {
        var page = (await OpenDrawingAsync("tool-flyout")).Page;
        var prompt = page.Locator("[data-viewer-command-prompt]");
        var circle = Tool(page, "circle");
        await circle.ClickAsync();
        await Pw.Expect(prompt).ToContainTextAsync("Center of circle");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).ToHaveTextAsync("›");

        await circle.ClickAsync(new() { Button = MouseButton.Right });
        var listed = page.Locator(".button-bar-panel [data-bb-action='command'] [data-tool]").Filter(new() { Visible = true });
        await Pw.Expect(listed).ToHaveCountAsync(5);
        (await listed.EvaluateAllAsync<string[]>("(icons) => icons.map((icon) => icon.getAttribute('data-tool'))"))
            .Should().Equal("circle", "circle2p", "circle3p", "circleTtr", "circleTtt");
        await Pw.Expect(circle).ToHaveAttributeAsync("aria-expanded", "true");
        await FlyoutTool(page, "circle3p").ClickAsync();
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).ToHaveTextAsync("›");
        // The button stays the circle by its centre.
        await circle.ClickAsync();
        await Pw.Expect(prompt).ToContainTextAsync("Center of circle");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).ToHaveTextAsync("›");

        // By the keys alone: the arrows walk the bar, Arrow down lists, Escape closes and gives the button its focus back.
        await circle.FocusAsync();
        await page.Keyboard.PressAsync("ArrowDown");
        await Pw.Expect(FlyoutTool(page, "circle")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(listed).ToHaveCountAsync(0);
        await Pw.Expect(circle).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("ArrowRight");
        await Pw.Expect(Tool(page, "arc")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("ArrowLeft");
        await page.Keyboard.PressAsync("ArrowDown");
        await Pw.Expect(FlyoutTool(page, "circle")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("ArrowDown");
        await Pw.Expect(FlyoutTool(page, "circle2p")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Enter");
        await Pw.Expect(prompt).Not.ToHaveTextAsync("›");
        await Pw.Expect(prompt).Not.ToContainTextAsync("Center of circle");
    }

    /// <summary>
    /// Command UI PRD SC5: who arranged their tools before the layouts were tidied keeps all they made. A window the set has nothing in
    /// any more shows with what they put there, and their own window opens with its tools.
    /// </summary>
    [Fact]
    public async Task What_a_user_arranged_before_the_layouts_were_tidied_is_still_there()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "tool-before")).Page;
        await page.GotoAsync("/query/my-drawings");
        await PutSettingsAsync(page, """
            {
              "toolPreset": "all",
              "toolChanges": [
                { "op": "place", "id": "cmd:move", "parent": "annotate/main", "after": null, "before": null },
                { "op": "place", "id": "u-0a", "parent": null, "after": "draw", "before": null, "data": { "name": "Daily" } },
                { "op": "place", "id": "u-0b", "parent": "u-0a", "after": null, "before": null, "data": { "name": "Tools" } },
                { "op": "place", "id": "u-0c", "parent": "u-0b", "after": null, "before": null, "data": { "command": "line" } }
              ]
            }
            """);
        // The arrangement of those days, with its floating windows: the new layout takes its place.
        await page.EvaluateAsync("() => localStorage.setItem('mercator.toolWindows', JSON.stringify({ root: { kind: 'stack', panes: ['drawing'] }, floating: [{ id: 'draw', bounds: { left: 900, top: 60 }, root: { kind: 'stack', panes: ['draw', 'annotate'] } }] }))");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);

        await Pw.Expect(Tool(page, "line", "u-0a")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Tool(page, "line", "draw")).ToBeVisibleAsync();
        await Pw.Expect(Tool(page, "move", "annotate")).ToBeVisibleAsync();
        await Pw.Expect(Tool(page, "move", "draw")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-tool-window-button='survey']")).ToHaveCountAsync(0);
    }

    /// <summary>
    /// #833, library update PRD D13: on a direct link the shell's content still slides open (0.3 s) when the editor first
    /// renders, and the windows were placed for the wider area, two columns on the same left. They are placed once it stands
    /// still: the tools' column is as wide as its six buttons, and the drawing has the rest.
    /// </summary>
    [Fact]
    public async Task A_drawing_opened_by_its_address_in_a_fresh_browser_has_its_tools_beside_it()
    {
        var first = await OpenDrawingAsync("tool-direct");
        var address = first.Page.Url;
        // The first browser leaves the drawing, so its lease is free; the second has nothing kept, as a new computer has.
        await first.Page.GotoAsync("/query/my-drawings");

        var page = await NewPageAsync(Devices["desktop"]);
        await BrowserSignIn.SignInAsync(page, Fixture.Host.AppUrl, first.Email, first.Password);
        await page.GotoAsync(address);
        await WaitForViewerAsync(page);
        await Pw.Expect(Window(page, "draw")).ToBeVisibleAsync(new() { Timeout = Timeout });

        // The shell slides and the dock shares its room some frames later, so a first read can find them on their way.
        var clock = Stopwatch.StartNew();
        while (true)
        {
            var main = (await page.Locator("main#spark-main").BoundingBoxAsync())!;
            var canvas = (await page.Locator("[data-viewer-canvas]").BoundingBoxAsync())!;
            var tools = (await Window(page, "draw").BoundingBoxAsync())!;
            if (Math.Abs(canvas.X - main.X - 238) <= 2 && tools.X + tools.Width <= canvas.X && Math.Abs(canvas.X + canvas.Width - main.X - main.Width) <= 1) break;
            if (clock.ElapsedMilliseconds > Timeout)
                throw new Xunit.Sdk.XunitException($"The main area runs from {main.X} to {main.X + main.Width}, the tools from {tools.X} to {tools.X + tools.Width}, and the drawing from {canvas.X} to {canvas.X + canvas.Width}");
            await Task.Delay(50);
        }
        await Pw.Expect(page.Locator(".dock-floating")).ToHaveCountAsync(0);
    }

    /// <summary>
    /// SC21: a failed load looked like "no changes", and the next save would have thrown the user's away. The arrangement
    /// this browser keeps must survive it too, with the place of the user's own window.
    /// </summary>
    [Fact]
    public async Task Settings_that_cannot_be_loaded_cost_the_user_nothing()
    {
        // The service worker would answer the request before the route below sees it.
        var page = await NewPageAsync(Devices["desktop"], ServiceWorkerPolicy.Block);
        var email = $"tool-failure-{Guid.NewGuid():N}@e2e.local";
        var password = $"Aa1!{Guid.NewGuid():N}";
        await Fixture.Host.SeedUserAsync(email, password, groupName: null);
        await BrowserSignIn.SignInAsync(page, Fixture.Host.AppUrl, email, password);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await CustomizeAsync(page);
        await NewWindowAsync(page);
        await page.Locator("[data-customize-done]").ClickAsync();
        var toggle = page.Locator("[data-tool-window-button^='u-']");
        var own = (await toggle.GetAttributeAsync("data-tool-window-button"))!;
        await StoredAsync(page, stored => stored.Contains(own), "the new window is saved");
        const string kept = "() => localStorage.getItem('mercator.toolLayouts')";
        var arrangement = await page.EvaluateAsync<string>(kept);
        arrangement.Should().Contain(own);

        var fail = true;
        await page.RouteAsync("**/api/mercator/settings", route =>
            fail && route.Request.Method == "GET" ? route.FulfillAsync(new() { Status = 500 }) : route.ContinueAsync());
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(Window(page, "draw")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(toggle).ToHaveCountAsync(0);
        await page.Locator("[data-tool-window-button='draw']").ClickAsync();
        await Pw.Expect(Window(page, "draw")).ToBeHiddenAsync();
        (await page.EvaluateAsync<string>(kept)).Should().Be(arrangement, "nothing is kept over an arrangement whose windows are not known");

        // The Windows menu offers another try instead of Customize, and then everything is there again.
        fail = false;
        await page.Locator("[data-tool-windows]").ClickAsync();
        await Pw.Expect(page.Locator("[data-tool-windows-customize]")).ToHaveCountAsync(0);
        await page.Locator("[data-tool-windows-retry]").ClickAsync();
        await Pw.Expect(Window(page, own)).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Window(page, "draw")).ToBeVisibleAsync();
    }
}

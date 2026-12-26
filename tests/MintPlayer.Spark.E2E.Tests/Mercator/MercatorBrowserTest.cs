using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// What Mercator's browser tests share: the screens they run at, a browser context per page (closed after the test), a
/// new user per test, and running an action from the list's action bar.
/// </summary>
public abstract class MercatorBrowserTest : IAsyncLifetime
{
    // The import, the upload and the first frame run in the browser, WebGL in software.
    protected const int Timeout = 60_000;

    /// <summary>A screen to test at: its size in CSS pixels, its pixel ratio, and whether it is touched.</summary>
    public sealed record Device(int Width, int Height, float Scale, bool Touch);

    /// <remarks>
    /// The desktop's drawing area is the 1280 by 800 it had before the editor moved into the shell (PRD §5.49): the menu
    /// (240 px) and the topbar sit beside and above it, and since the command UI PRD (D61) the tools' column too (229 px and its
    /// divider of 14). The drafting tests pick points clear of the command line's panel (40rem at the canvas's bottom left), and
    /// those points assume the drawing's centre at 640 px.
    /// </remarks>
    protected static readonly Dictionary<string, Device> Devices = new()
    {
        ["desktop"] = new(1763, 860, 1, Touch: false),
        ["tablet"] = new(820, 1180, 2, Touch: true),
        ["phone"] = new(390, 844, 3, Touch: true),
    };

    /// <summary>A new user, signed in on a page of their own.</summary>
    protected sealed record SignedIn(IPage Page, string UserId, string Email, string Password);

    private readonly List<IBrowserContext> _contexts = [];
    private readonly List<BrowserCoverage.Recorder> _recorders = [];

    // Each page's console errors and uncaught errors, its workers' included: what a failed wait for the viewer reports.
    private readonly Dictionary<IPage, List<string>> _errors = [];

    protected MercatorBrowserTest(MercatorE2ECollectionFixture fixture) => Fixture = fixture;

    protected MercatorE2ECollectionFixture Fixture { get; }

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        // The coverage is read while the pages and their workers are still there (SPARK_E2E_BROWSER_COVERAGE).
        foreach (var recorder in _recorders) await recorder.StopAsync();
        foreach (var context in _contexts) await context.CloseAsync();
    }

    protected static FilePayload LineFile() => new()
    {
        Name = "line.dxf",
        MimeType = "application/dxf",
        Buffer = MercatorTestHost.LineDrawing(),
    };

    /// <summary>
    /// <c>line.dxf</c> with <paramref name="count"/> more lines in model space, each with a handle of its own (about 120
    /// bytes a line): line <c>i</c> runs from (152000 + 5 (i mod 1000), 168100 + 5 (i div 1000)) by (3, 3).
    /// </summary>
    protected static FilePayload ManyLinesFile(int count)
    {
        var text = Encoding.Latin1.GetString(MercatorTestHost.LineDrawing());
        var newline = text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        const int firstHandle = 0x1000;

        // The ENTITIES section ends with "  0 / ENDSEC"; the new lines go just before it.
        var entities = text.IndexOf($"{newline}ENTITIES{newline}", StringComparison.Ordinal);
        var end = text.IndexOf($"{newline}  0{newline}ENDSEC", entities, StringComparison.Ordinal) + newline.Length;
        var lines = new StringBuilder(count * 130);
        for (var i = 0; i < count; i++)
        {
            var x = (152_000 + i % 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            var y = (168_100 + i / 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            var x2 = (152_003 + i % 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            var y2 = (168_103 + i / 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            lines.Append(string.Join(newline,
                "  0", "LINE", "  5", (firstHandle + i).ToString("X", CultureInfo.InvariantCulture), "330", "17",
                "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbLine",
                " 10", x, " 20", y, " 30", "0.0", " 11", x2, " 21", y2, " 31", "0.0")).Append(newline);
        }
        text = text.Insert(end, lines.ToString());

        // The handle seed stays past every handle in the file.
        var seed = (firstHandle + count).ToString("X", CultureInfo.InvariantCulture);
        text = Regex.Replace(text, @"(\$HANDSEED\r?\n  5\r?\n)[0-9A-Fa-f]+", $"${{1}}{seed}");

        return new FilePayload
        {
            Name = "many-lines.dxf",
            MimeType = "application/dxf",
            Buffer = Encoding.Latin1.GetBytes(text),
        };
    }

    /// <summary>
    /// <c>line.dxf</c> with a plane and its border (<c>docs/mercator_PRD.md</c> §5.55, M-e): a solid HATCH 1001 of colour 2
    /// over (152002, 168006)–(152004, 168008), associative, whose boundary is the closed LWPOLYLINE 1000, ByLayer, around
    /// (152001, 168005)–(152005, 168009). The polyline is drawn a unit outside the hatch's own path, unlike AutoCAD's, so
    /// a click on the hatch's edge picks the hatch alone. Both lie inside the lines' extents, so the view opens as on
    /// <c>line.dxf</c>.
    /// </summary>
    protected static FilePayload PlaneWithBorderFile()
    {
        var text = Encoding.Latin1.GetString(MercatorTestHost.LineDrawing());
        var newline = text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        var entities = text.IndexOf($"{newline}ENTITIES{newline}", StringComparison.Ordinal);
        var end = text.IndexOf($"{newline}  0{newline}ENDSEC", entities, StringComparison.Ordinal) + newline.Length;
        string[] polyline =
        [
            "  0", "LWPOLYLINE", "  5", "1000", "102", "{ACAD_REACTORS", "330", "1001", "102", "}", "330", "17",
            "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbPolyline", " 90", "4", " 70", "1",
            " 10", "152001.0", " 20", "168005.0", " 10", "152005.0", " 20", "168005.0",
            " 10", "152005.0", " 20", "168009.0", " 10", "152001.0", " 20", "168009.0",
        ];
        string[] hatch =
        [
            "  0", "HATCH", "  5", "1001", "330", "17", "100", "AcDbEntity", "  8", "SURVEY", " 62", "2", "100", "AcDbHatch",
            " 10", "0.0", " 20", "0.0", " 30", "0.0", "210", "0.0", "220", "0.0", "230", "1.0", "  2", "SOLID", " 70", "1",
            " 71", "1", " 91", "1", " 92", "3", " 72", "0", " 73", "1", " 93", "4",
            " 10", "152002.0", " 20", "168006.0", " 10", "152004.0", " 20", "168006.0",
            " 10", "152004.0", " 20", "168008.0", " 10", "152002.0", " 20", "168008.0",
            " 97", "1", "330", "1000", " 75", "0", " 76", "1", " 98", "0",
        ];
        text = text.Insert(end, string.Join(newline, polyline.Concat(hatch)) + newline);
        text = Regex.Replace(text, @"(\$HANDSEED\r?\n  5\r?\n)[0-9A-Fa-f]+", "${1}1002");
        return new FilePayload
        {
            Name = "plane-with-border.dxf",
            MimeType = "application/dxf",
            Buffer = Encoding.Latin1.GetBytes(text),
        };
    }

    /// <summary>
    /// <c>line.dxf</c> with a survey POINT 1000 at (152009, 168008), a few units from every line, inside the lines' extents
    /// so the view opens as on <c>line.dxf</c>. A point's only grip is the point itself.
    /// </summary>
    protected static FilePayload PointFile()
    {
        var text = Encoding.Latin1.GetString(MercatorTestHost.LineDrawing());
        var newline = text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        var entities = text.IndexOf($"{newline}ENTITIES{newline}", StringComparison.Ordinal);
        var end = text.IndexOf($"{newline}  0{newline}ENDSEC", entities, StringComparison.Ordinal) + newline.Length;
        string[] point =
        [
            "  0", "POINT", "  5", "1000", "330", "17", "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbPoint",
            " 10", "152009.0", " 20", "168008.0", " 30", "0.0",
        ];
        text = text.Insert(end, string.Join(newline, point) + newline);
        text = Regex.Replace(text, @"(\$HANDSEED\r?\n  5\r?\n)[0-9A-Fa-f]+", "${1}1001");
        return new FilePayload
        {
            Name = "point.dxf",
            MimeType = "application/dxf",
            Buffer = Encoding.Latin1.GetBytes(text),
        };
    }

    protected async Task<IPage> NewPageAsync(Device device, ServiceWorkerPolicy serviceWorkers = ServiceWorkerPolicy.Allow)
    {
        var context = await Fixture.Browser.NewContextAsync(new BrowserNewContextOptions
        {
            IgnoreHTTPSErrors = true,
            BaseURL = Fixture.Host.AppUrl,
            ViewportSize = new ViewportSize
            {
                Width = device.Width,
                Height = device.Height,
            },
            DeviceScaleFactor = device.Scale,
            HasTouch = device.Touch,
            IsMobile = device.Touch,
            ServiceWorkers = serviceWorkers,
        });
        _contexts.Add(context);
        var recorder = BrowserCoverage.Enabled ? new BrowserCoverage.Recorder(context) : null;
        if (recorder is not null) _recorders.Add(recorder);
        var page = await context.NewPageAsync();
        if (recorder is not null) await recorder.AttachAsync(page);
        var errors = new List<string>();
        _errors[page] = errors;
        // A web worker's console messages come through the page too.
        page.Console += (_, message) =>
        {
            if (message.Type == "error") lock (errors) errors.Add(message.Worker is null ? message.Text : $"worker: {message.Text}");
        };
        page.PageError += (_, error) =>
        {
            lock (errors) errors.Add(error);
        };
        return page;
    }

    /// <summary>
    /// Waits for the viewer on <paramref name="page"/> to have opened its drawing. A drawing that failed, or a viewer
    /// that never got there, fails the test with what the page showed and the errors it logged.
    /// </summary>
    protected async Task WaitForViewerAsync(IPage page)
    {
        var status = page.Locator("[data-viewer-status='ready'], [data-viewer-status='failed']");
        try
        {
            await Pw.Expect(status).ToBeVisibleAsync(new() { Timeout = Timeout });
        }
        catch (PlaywrightException exception)
        {
            throw new Xunit.Sdk.XunitException($"The viewer did not open its drawing. {exception.Message}{Environment.NewLine}{ErrorsOf(page)}");
        }
        var state = await status.GetAttributeAsync("data-viewer-status");
        if (state != "ready")
        {
            throw new Xunit.Sdk.XunitException($"The drawing failed to open: {await status.InnerTextAsync()}{Environment.NewLine}{ErrorsOf(page)}");
        }
    }

    private string ErrorsOf(IPage page)
    {
        if (!_errors.TryGetValue(page, out var errors)) return "The page logged no errors.";
        lock (errors)
        {
            return errors.Count == 0
                ? "The page logged no errors."
                : $"The page logged:{Environment.NewLine}{string.Join(Environment.NewLine, errors)}";
        }
    }

    /// <summary>
    /// A page signed in as a new user of its own, so each test starts with an empty list. <paramref name="groupName"/> puts the
    /// user in a group: the PCB program unit's rights are the administrators' until P4 (<c>docs/mercator_pcb_PRD.md</c> D25).
    /// </summary>
    /// <param name="asksPcbMaker">The user is asked who makes their boards when their first design opens; nobody else's tests are about that.</param>
    protected async Task<SignedIn> SignInNewUserAsync(Device device, string name, string? groupName = null, bool asksPcbMaker = false)
    {
        var email = $"{name}-{Guid.NewGuid():N}@e2e.local";
        var password = $"Aa1!{Guid.NewGuid():N}";
        var userId = await Fixture.Host.SeedUserAsync(email, password, groupName);
        if (!asksPcbMaker) await Fixture.Host.SeedNoPcbMakerAsync(userId);
        var page = await NewPageAsync(device);
        await BrowserSignIn.SignInAsync(page, Fixture.Host.AppUrl, email, password);
        return new SignedIn(page, userId, email, password);
    }

    protected async Task<IPage> SignedInPageAsync(Device device, string name) => (await SignInNewUserAsync(device, name)).Page;

    /// <summary>
    /// Types a line into the command line and presses Enter. The strip is hidden while no command prompts (owner, §5.54):
    /// the toolbar's button shows it first, as a user would.
    /// </summary>
    /// <remarks>
    /// On CI, on a tablet and a phone right after a layout switch, a press of the button was seen to leave the strip hidden (PR #870,
    /// <c>docs/mercator_pcb_PRD.md</c> §9; the cause is not located, and three local runs did not show it). The button is pressed again
    /// only while the strip stays hidden, so a press never hides a shown strip; if it still does not show, the message carries the
    /// strip's state for the next look.
    /// </remarks>
    protected static async Task CommandAsync(IPage page, string text)
    {
        // A press outside the strip while no command runs (a layout tab, a dialog's button) hides it, but only at the page's next
        // render, and a strip that hides lets go of what was typed. Read before that render, the strip still looked shown: the text was
        // typed, the render cleared it, and Enter ran the last command again (PCB PRD §9: HLABEL ran where SHEETSYMBOL was typed).
        await RenderedAsync(page);
        var shown = page.Locator("[data-viewer-command-shown]");
        for (var press = 1; await shown.CountAsync() == 0; press++)
        {
            await page.Locator("[data-viewer-command-toggle]").ClickAsync();
            try
            {
                await Pw.Expect(shown).ToHaveCountAsync(1);
            }
            catch (PlaywrightException exception) when (press >= 3)
            {
                throw new PlaywrightException($"The command strip stayed hidden after {press} presses of its button ({await CommandStripStateAsync(page)}).", exception);
            }
            catch (PlaywrightException)
            {
                // Pressed again below while it is still hidden.
            }
        }
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    /// <summary>
    /// Two animation frames: Angular's zoneless scheduler renders at the first frame or timeout after a change, so what the last press
    /// changed is on the page, its effects run.
    /// </summary>
    protected static Task RenderedAsync(IPage page)
        => page.EvaluateAsync("() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");

    /// <summary>
    /// Starts recording what the command line shows: each change of its last lines or its prompt, with the page's time in ms. The strip
    /// keeps three lines on screen, too few to say what led to a failure; <see cref="RecordedCommandLinesAsync"/> reads the record. It
    /// lives in the page's window, so it lasts until the page reloads.
    /// </summary>
    protected static Task RecordCommandLinesAsync(IPage page)
        => page.EvaluateAsync(
            """
            () => {
              if (window.__commandLines) return;
              const record = (window.__commandLines = []);
              let last = '';
              const take = () => {
                const lines = [...document.querySelectorAll('[data-viewer-command-lines] > *')].map((line) => line.textContent.trim());
                const prompt = document.querySelector('[data-viewer-command-prompt]')?.textContent?.trim() ?? '';
                const now = `${lines.at(-1) ?? ''} || ${prompt}`;
                if (now === last) return;
                last = now;
                record.push(`${Math.round(performance.now())} ${now}`);
                if (record.length > 200) record.shift();
              };
              new MutationObserver(take).observe(document.body, { subtree: true, childList: true, characterData: true });
            }
            """);

    /// <summary>The command line's recorded changes (<see cref="RecordCommandLinesAsync"/>), the last 24, for a failure's message.</summary>
    protected static async Task<string> RecordedCommandLinesAsync(IPage page)
    {
        var record = await page.EvaluateAsync<string[]>("() => (window.__commandLines ?? []).slice(-24)");
        return record.Length == 0 ? "(nothing recorded)" : string.Join(" ¦ ", record);
    }

    /// <summary>What the page shows of the command strip and its button, for a failure's message.</summary>
    private static Task<string> CommandStripStateAsync(IPage page)
        => page.EvaluateAsync<string>(
            """
            () => {
              const toggles = [...document.querySelectorAll('[data-viewer-command-toggle]')].map((b) => `${b.getAttribute('aria-pressed')}@${Math.round(b.getBoundingClientRect().width)}px`);
              const strips = document.querySelectorAll('[data-viewer-command-line]').length;
              const prompt = document.querySelector('[data-viewer-command-prompt]')?.textContent?.trim() ?? 'none';
              const status = [...document.querySelectorAll('[data-viewer-status]')].map((e) => e.getAttribute('data-viewer-status')).join(',');
              const focused = document.activeElement?.tagName ?? 'none';
              return `buttons ${toggles.join(',')}; strips ${strips}; prompt "${prompt}"; status ${status}; focus ${focused}`;
            }
            """);

    /// <summary>A command started, and each line typed once its prompt is up (not the idle "›").</summary>
    protected static async Task RunAsync(IPage page, string command, params string[] lines)
    {
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await CommandAsync(page, command);
        foreach (var line in lines)
        {
            await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
            await CommandAsync(page, line);
        }
        // Until the page renders, the suggestions for what was typed still cover the drawing: a click at once took "lengthen" from the list
        // of L, in place of a point (#945's CI).
        await RenderedAsync(page);
    }

    /// <summary>The drawing's changes are stored.</summary>
    protected static Task SavedAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

    /// <summary>
    /// The properties panel of the shape at a canvas position, the one place to edit a shape's style
    /// (<c>docs/mercator_style_editor_PRD.md</c> D1): the menu of a right click on the shape, then Properties. A right click
    /// on a shape not selected makes it the selection. The panel has no backdrop and stays beside the drawing, where it can
    /// cover the next shape a test presses: <see cref="ClosePropertiesAsync"/> closes it first.
    /// </summary>
    protected static async Task OpenPropertiesAsync(IPage page, Position at)
    {
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Button = MouseButton.Right, Position = at });
        var menu = page.Locator("[data-viewer-shape-menu]");
        await Pw.Expect(menu).ToBeVisibleAsync();
        await menu.Locator("[data-shape-menu='properties']").ClickAsync();
        await Pw.Expect(page.Locator("[data-properties-panel]").First).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>
    /// A field of the properties panel: of its form over the whole selection (<c>all</c>), or with several kinds selected of
    /// a kind's tab (<c>point</c>, <c>line</c>, <c>plane</c>, <c>other</c>; D2). bs-tab-control renders a tab's content
    /// outside its bs-tab-page, so the form carries its target itself.
    /// </summary>
    protected static ILocator PropertiesField(IPage page, string name, string form = "all") =>
        page.Locator($"[data-properties-form='{form}'] [data-spark-attribute='{name}']");

    /// <summary>Closes the properties panel with Ctrl+1, its own key (§5.38), which acts from a field of the panel too.</summary>
    protected static async Task ClosePropertiesAsync(IPage page)
    {
        await page.Keyboard.PressAsync("Control+1");
        await Pw.Expect(page.Locator("[data-properties-panel]")).ToHaveCountAsync(0);
    }

    /// <summary>
    /// Uploads <paramref name="files"/> into the folder open on My drawings with the file manager's Upload
    /// (<c>docs/mercator_drawing_folders_PRD.md</c> D16): its button opens the browser's file chooser. One drawing file opens
    /// its drawing once it is imported (D7).
    /// </summary>
    protected static async Task UploadAsync(IPage page, params FilePayload[] files)
    {
        var upload = page.Locator("bs-file-manager [data-fm-command='upload']");
        await Pw.Expect(upload).ToBeEnabledAsync(new() { Timeout = Timeout });
        var chooser = await page.RunAndWaitForFileChooserAsync(() => upload.ClickAsync());
        await chooser.SetFilesAsync(files);
    }

    /// <summary>
    /// A tool's button in the tools' window (<c>docs/mercator_tool_customization_PRD.md</c> D22), or in the window named. Its icon
    /// carries the tool's id; a flyout's is its first tool's (<c>docs/mercator_command_ui_PRD.md</c> D9). A window of one row also
    /// holds a hidden copy of every button to measure them by, and those have no action.
    /// </summary>
    protected static ILocator Tool(IPage page, string tool, string? window = null) =>
        page.Locator($"[data-tool-window{(window is null ? "" : $"='{window}'")}] [data-bb-action='command']:has([data-tool='{tool}'])");

    /// <summary>The tools a flyout lists while it is open. A closed one stays on the page, hidden, so only what is seen counts.</summary>
    protected static ILocator FlyoutTool(IPage page, string tool) =>
        page.Locator($".button-bar-panel [data-bb-action='command']:has([data-tool='{tool}'])").Filter(new() { Visible = true });

    /// <summary>Runs a tool that stands behind another's button: a right click lists them (command UI PRD D9).</summary>
    protected static async Task RunFlyoutToolAsync(IPage page, string button, string tool)
    {
        await Tool(page, button).ClickAsync(new() { Button = MouseButton.Right });
        await FlyoutTool(page, tool).ClickAsync();
    }

    /// <summary>
    /// A button of the editor's top bar. On a phone and a tablet the bar is a priority nav, which holds each button three times: to
    /// measure it, in the bar, and behind "More" (command UI PRD D64).
    /// </summary>
    protected static ILocator TopBar(IPage page, string selector) => page.Locator($"[data-bar='toolbar'] {selector}").Filter(new() { Visible = true });

    /// <summary>
    /// The Parts window's part of this name, taken to place (command UI PRD D44): the prompt asks where it goes after it. The window
    /// stays open, and so does what was searched for.
    /// </summary>
    protected static async Task TakePartAsync(IPage page, string component)
    {
        var search = page.Locator("[data-pcb-place-search]");
        await Pw.Expect(search).ToBeVisibleAsync(new() { Timeout = Timeout });
        await search.FillAsync(component);
        // In the design already, it stands in both lists.
        await page.Locator($"[data-pcb-place-row='{component}'] [data-pcb-place-choose]").First.ClickAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToContainTextAsync("Place the", new() { Timeout = Timeout });
    }

    /// <summary>PLACE, and the part it asks for.</summary>
    protected static async Task PlacePartAsync(IPage page, string component)
    {
        await CommandAsync(page, "PLACE");
        await TakePartAsync(page, component);
    }

    /// <summary>
    /// "Import a design…" on My PCB designs, with one file. What the import left out is listed first, when there is any; the design
    /// opens from there.
    /// </summary>
    protected async Task ImportDesignAsync(IPage page, string name, string text)
    {
        await page.GotoAsync("/query/my-pcb-designs");
        // The action bar draws each action more than once (to measure, and for "More"): the visible button opens the file chooser.
        var chooser = await page.RunAndWaitForFileChooserAsync(() => ClickInActionBarAsync(page, "[data-pcb-design-import]"), new() { Timeout = Timeout });
        var opened = page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await chooser.SetFilesAsync(new FilePayload
        {
            Name = name,
            MimeType = "application/xml",
            Buffer = Encoding.UTF8.GetBytes(text),
        });
        var report = page.Locator("[data-pcb-design-import-report]").Filter(new() { Visible = true });
        var first = await Task.WhenAny(opened, report.WaitForAsync(new() { Timeout = Timeout }));
        if (first != opened)
        {
            await Pw.Expect(page.Locator("[data-pcb-design-import-failed]").Filter(new() { Visible = true })).ToHaveCountAsync(0);
            await page.Locator("[data-pcb-design-import-open]").Filter(new() { Visible = true }).ClickAsync();
        }
        await opened;
        await WaitForViewerAsync(page);
    }

    /// <summary>Runs a list action: from the action bar, or from its "More" menu on a narrow screen.</summary>
    protected static Task RunActionAsync(IPage page, string action) => ClickInActionBarAsync(page, $".spark-actionbar [data-action='{action}']");

    /// <summary>Clicks a button of the editor's top bar: where it shows, or behind "More".</summary>
    protected static Task ClickInTopBarAsync(IPage page, string selector) => ClickInNavAsync(page, $"[data-bar='toolbar'] {selector}", "[data-bar='toolbar']");

    /// <summary>
    /// Clicks a button of the action bar: where it shows, or in the "More" menu on a narrow screen. The bar's priority nav holds a copy of
    /// each button for measuring and one for the menu, so only a visible one is clicked. The nav measures again after its first layout:
    /// "More" can show at first and go once every button fits (the tablet, PR #870), so the choice is made again until a click lands.
    /// </summary>
    protected static Task ClickInActionBarAsync(IPage page, string selector) => ClickInNavAsync(page, selector, ".spark-actionbar");

    /// <summary>The plot dialog, switched to its Images mode.</summary>
    protected static async Task OpenImagesAsync(IPage page)
    {
        await CommandAsync(page, "PLOT");
        await Pw.Expect(page.Locator("[data-plot]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-plot-mode='images']").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>
    /// A new export of the format whose option has this label, with the zone as it is: the export is selected afterwards, so its
    /// rows are shown. "Icon (.ico)" is the form's own default, so it needs no choice.
    /// </summary>
    protected static async Task NewExportAsync(IPage page, string? formatLabel)
    {
        if (formatLabel is not null)
        {
            await page.Locator("[data-image-new-format] select").First.SelectOptionAsync(new SelectOptionValue { Label = formatLabel });
        }
        var create = page.Locator("[data-image-new]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        var listed = page.Locator("[data-image-export-pick] option");
        var before = await listed.CountAsync();
        await create.ClickAsync();
        // The fields of the export shown before stay on screen and are reused for the new one: until the panel lists and shows the new
        // export, a field typed into would be the old export's, and Angular would then overwrite it with the new export's value. A run
        // that typed the ANI's frame rate in that window read 12, the default, where it typed 10 (2026-12-16).
        await Pw.Expect(listed).ToHaveCountAsync(before + 1, new() { Timeout = Timeout });
        if (formatLabel is not null)
        {
            await Pw.Expect(page.Locator("[data-image-format] select option:checked")).ToHaveTextAsync(formatLabel, new() { Timeout = Timeout });
        }
        await Pw.Expect(page.Locator("[data-image-rows]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>Presses Export and takes the one file the browser downloads (one file is downloaded as it is, not zipped).</summary>
    protected static async Task<(string Name, byte[] Bytes)> ExportOneFileAsync(IPage page)
    {
        var start = page.Locator("[data-image-start]");
        await Pw.Expect(start).ToBeEnabledAsync(new() { Timeout = Timeout });
        var download = await page.RunAndWaitForDownloadAsync(() => start.ClickAsync(), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-image-failed], [data-image-error]")).ToHaveCountAsync(0);
        return (download.SuggestedFilename, await File.ReadAllBytesAsync(await download.PathAsync()));
    }

    /// <summary>What a browser reads in an image: its size, the alpha in its corner, how many pixels hide what is behind them, and its colours.</summary>
    protected sealed record Seen(int Width, int Height, int Corner, int Opaque, int Colours);

    protected static async Task<Seen> LookAtAsync(IPage page, byte[] image, string type)
    {
        var seen = await page.EvaluateAsync<int[]>(
        """
        async ([base64, type]) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const g = canvas.getContext('2d');
          g.drawImage(bitmap, 0, 0);
          const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
          const seen = new Set();
          let opaque = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] === 255) opaque++;
            seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
          }
          return [bitmap.width, bitmap.height, data[3], opaque, seen.size];
        }
        """,
        new[] { Convert.ToBase64String(image), type });
        return new Seen(seen[0], seen[1], seen[2], seen[3], seen[4]);
    }

    /// <summary>
    /// How two PNGs of one size differ: the pixels that aren't the same, those of them whose colour isn't next to them in the other
    /// picture either, and the largest difference in one channel. A line's edge that falls a hair further makes the first, not the second.
    /// </summary>
    protected sealed record Difference(int Pixels, int Elsewhere, int Largest);

    protected static async Task<Difference> DifferenceAsync(IPage page, byte[] one, byte[] other)
    {
        var found = await page.EvaluateAsync<int[]>(
        """
        async (images) => {
          const [a, b] = await Promise.all(images.map(async (base64) => {
            const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
            g.drawImage(bitmap, 0, 0);
            return g.getImageData(0, 0, bitmap.width, bitmap.height);
          }));
          if (a.width !== b.width || a.height !== b.height) return [-1, -1, -1];
          const apart = (p, i, q, j) => Math.max(...[0, 1, 2, 3].map((k) => Math.abs(p.data[i + k] - q.data[j + k])));
          const beside = (p, i, q, x, y) => {
            for (let v = Math.max(0, y - 1); v <= Math.min(q.height - 1, y + 1); v++)
              for (let u = Math.max(0, x - 1); u <= Math.min(q.width - 1, x + 1); u++) if (apart(p, i, q, (v * q.width + u) * 4) <= 64) return true;
            return false;
          };
          let [pixels, elsewhere, largest] = [0, 0, 0];
          for (let y = 0; y < a.height; y++) {
            for (let x = 0; x < a.width; x++) {
              const i = (y * a.width + x) * 4;
              const by = apart(a, i, b, i);
              if (by === 0) continue;
              pixels++;
              largest = Math.max(largest, by);
              if (!beside(a, i, b, x, y) || !beside(b, i, a, x, y)) elsewhere++;
            }
          }
          return [pixels, elsewhere, largest];
        }
        """,
        new[] { Convert.ToBase64String(one), Convert.ToBase64String(other) });
        return new Difference(found[0], found[1], found[2]);
    }

    private static async Task ClickInNavAsync(IPage page, string selector, string bar)
    {
        var button = page.Locator(selector).Filter(new() { Visible = true });
        // The button, not its label: the editor's bar draws dots instead of one.
        var more = page.Locator($"{bar} .priority-nav-more-toggle").Filter(new() { Visible = true });
        var until = DateTime.UtcNow.AddMilliseconds(Timeout);
        while (true)
        {
            await button.Or(more).First.WaitForAsync(new() { Timeout = Timeout });
            if (await button.First.IsVisibleAsync())
            {
                await button.First.ClickAsync();
                return;
            }
            try
            {
                await more.First.ClickAsync(new() { Timeout = 2_000 });
                await button.First.ClickAsync(new() { Timeout = 2_000 });
                return;
            }
            catch (TimeoutException) when (DateTime.UtcNow < until)
            {
                // The nav measured again meanwhile: the button shows in the bar now, or the menu closed with the new layout.
                await page.Keyboard.PressAsync("Escape");
            }
        }
    }
}

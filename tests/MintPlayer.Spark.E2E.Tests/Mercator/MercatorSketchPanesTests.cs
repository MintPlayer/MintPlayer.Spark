using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A drawing's sketches side by side (<c>docs/mercator_PRD.md</c> §5.56): a paper layout in a pane of its own beside model
/// space, over one drawing and one command line. What is drawn in the one shows in the other, a command stays with the
/// sketch it was started in, and the drawing opens again with its sketches as they were left.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorSketchPanesTests : MercatorBrowserTest
{
    /// <summary>The block records of line.dxf's two layouts.</summary>
    private const string Model = "17";
    private const string Paper = "1B";

    public MercatorSketchPanesTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>
    /// line.dxf with a viewport on its paper layout, an A3 sheet: 400 by 270 mm about the sheet's centre, showing 27 units
    /// of model space's height about (152005, 168012.5), the middle of its three lines.
    /// </summary>
    private static FilePayload ViewportFile()
    {
        var text = Encoding.Latin1.GetString(MercatorTestHost.LineDrawing());
        var newline = text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        var entities = text.IndexOf($"{newline}ENTITIES{newline}", StringComparison.Ordinal);
        var end = text.IndexOf($"{newline}  0{newline}ENDSEC", entities, StringComparison.Ordinal) + newline.Length;
        // A paper space's first viewport is the sheet itself, and its second the one that shows something.
        string[] Viewport(string handle, string id, string width, string height, string x, string y, string shown) =>
        [
            "  0", "VIEWPORT", "  5", handle, "330", Paper, "100", "AcDbEntity", " 67", "1", "  8", "SURVEY", "100", "AcDbViewport",
            " 10", "210.0", " 20", "148.5", " 30", "0.0", " 40", width, " 41", height, " 68", id, " 69", id,
            " 12", x, " 22", y, " 13", "0.0", " 23", "0.0", " 14", "10.0", " 24", "10.0", " 15", "10.0", " 25", "10.0",
            " 16", "0.0", " 26", "0.0", " 36", "1.0", " 17", "0.0", " 27", "0.0", " 37", "0.0",
            " 42", "50.0", " 43", "0.0", " 44", "0.0", " 45", shown, " 50", "0.0", " 51", "0.0", " 72", "100", " 90", "32864",
        ];
        string[] viewports =
        [
            .. Viewport("1000", "1", "420.0", "297.0", "210.0", "148.5", "297.0"),
            .. Viewport("1001", "2", "400.0", "270.0", "152005.0", "168012.5", "27.0"),
        ];
        text = text.Insert(end, string.Join(newline, viewports) + newline);
        text = Regex.Replace(text, @"(\$HANDSEED\r?\n  5\r?\n)[0-9A-Fa-f]+", "${1}1002");
        return new FilePayload
        {
            Name = "viewport.dxf",
            MimeType = "application/dxf",
            Buffer = Encoding.Latin1.GetBytes(text),
        };
    }

    private async Task<IPage> OpenDrawingAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, ViewportFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await ReadyAsync(page);
        return page;
    }

    private async Task ReadyAsync(IPage page)
    {
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
    }

    /// <summary>A sketch's pane: model space's, or the paper layout's.</summary>
    private static ILocator Sketch(IPage page, string sketch) => page.Locator($"[data-sketch='{sketch}']");

    /// <summary>The panes on screen: the dock keeps a closed pane's content in the page, hidden.</summary>
    private static ILocator Shown(IPage page) => page.Locator("[data-sketch]:visible");

    /// <summary>The dock's tab of a sketch's pane, while two or more are open (D82).</summary>
    private static ILocator Tab(IPage page, string pane) => page.Locator($".dock-tab[data-pane='{pane}']");

    /// <summary>The × on that tab.</summary>
    private static ILocator Close(IPage page, string pane) => page.Locator($".dock-tab__close[data-pane='{pane}']");

    /// <summary>Drags a sketch's tab onto a side of another's pane, or into its tabs: the arrows the dock shows over it.</summary>
    private static async Task DragTabAsync(IPage page, string pane, ILocator over, string zone)
    {
        var tab = (await Tab(page, pane).BoundingBoxAsync())!;
        var target = (await over.BoundingBoxAsync())!;
        await page.Mouse.MoveAsync(tab.X + 15, tab.Y + tab.Height / 2);
        await page.Mouse.DownAsync();
        await page.Mouse.MoveAsync(tab.X + 30, tab.Y + tab.Height + 30, new() { Steps = 5 });
        await page.Mouse.MoveAsync(target.X + target.Width * 0.3f, target.Y + target.Height * 0.3f, new() { Steps = 10 });
        var arrow = page.Locator($".dock-drop-joystick__button[data-zone='{zone}']");
        await Pw.Expect(arrow).ToBeVisibleAsync();
        var at = (await arrow.BoundingBoxAsync())!;
        await page.Mouse.MoveAsync(at.X + at.Width / 2, at.Y + at.Height / 2, new() { Steps = 5 });
        await page.Mouse.UpAsync();
    }

    private static ILocator LayoutButton(IPage page, string owner) => page.Locator($"[data-viewer-layouts] [data-layout='{owner}']");

    private static async Task ExpectActiveAsync(IPage page, string sketch) =>
        await Pw.Expect(page.Locator("[data-sketch-active]")).ToHaveAttributeAsync("data-sketch", sketch, new() { Timeout = Timeout });

    /// <summary>"Side by side" after the layouts' buttons, and a layout in it.</summary>
    private static async Task BesideAsync(IPage page, string owner)
    {
        await page.Locator("[data-viewer-side-by-side]").ClickAsync();
        var item = page.Locator($"[data-layout-beside='{owner}']");
        await Pw.Expect(item).ToBeVisibleAsync();
        await item.ClickAsync();
    }

    /// <summary>
    /// The edge pixels of a pane's own canvas: the copy of the renderer's frame that a pane not active shows (D85). The
    /// active pane's is empty, over the renderer's own canvas. A pixel is an edge when it differs from the one left of it or
    /// above it, so a line adds about twice its length whatever it is drawn on: light on model space's dark background, dark
    /// on a sheet's white paper (annotation PRD). An empty canvas has none.
    /// </summary>
    private static Task<int> CopiedPixelsAsync(ILocator sketch) => sketch.Locator("canvas").First.EvaluateAsync<int>("""
        (canvas) => {
          const { width, height } = canvas;
          const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
          const differs = (a, b) =>
            Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]) + Math.abs(data[a + 3] - data[b + 3]) > 60;
          let edges = 0;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const i = (y * width + x) * 4;
              if ((x > 0 && differs(i, i - 4)) || (y > 0 && differs(i, i - 4 * width))) edges++;
            }
          }
          return edges;
        }
        """);

    private static async Task<int> WaitForCopyAsync(ILocator sketch, Func<int, bool> condition, string because)
    {
        var clock = Stopwatch.StartNew();
        while (true)
        {
            var lit = await CopiedPixelsAsync(sketch);
            if (condition(lit)) return lit;
            if (clock.ElapsedMilliseconds > Timeout) throw new Xunit.Sdk.XunitException($"{because}, but its copy has {lit} edge pixels");
            await Task.Delay(100);
        }
    }

    /// <summary>A point of a pane near its top left, clear of the command line's strip.</summary>
    private static readonly Position Corner = new() { X = 30, Y = 30 };

    [Fact]
    public async Task A_layout_opens_beside_model_space_shows_what_is_drawn_there_and_comes_back_as_it_was_left()
    {
        var page = await OpenDrawingAsync("sketches");
        var model = Sketch(page, "model");
        var paper = Sketch(page, Paper);

        // One sketch looks as a drawing always did (D82): no tab and no frame.
        await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
        await Pw.Expect(Tab(page, "drawing")).ToHaveCountAsync(0);
        var whole = (await model.BoundingBoxAsync())!;

        // Beside it (D81): the new pane takes the right half, and model space stays the active one.
        await BesideAsync(page, Paper);
        await Pw.Expect(paper).ToBeVisibleAsync(new() { Timeout = Timeout });
        await ExpectActiveAsync(page, "model");
        await Pw.Expect(Tab(page, "drawing")).ToBeVisibleAsync();
        await Pw.Expect(Tab(page, $"sketch:{Paper}")).ToContainTextAsync("Layout1");
        var left = (await model.BoundingBoxAsync())!;
        var right = (await paper.BoundingBoxAsync())!;
        right.X.Should().BeGreaterThanOrEqualTo(left.X + left.Width, "the layout stands to the right of model space");
        Math.Abs(left.Width - right.Width).Should().BeLessThanOrEqualTo(2, "each has half of what model space had");
        (left.Width + right.Width).Should().BeGreaterThan(whole.Width * 0.95f, "and the two fill it");

        // A line drawn in model space shows through the layout's viewport at once.
        var before = await WaitForCopyAsync(paper, lit => lit > 0, "the layout shows model space's lines through its viewport");
        await CommandAsync(page, "L");
        await CommandAsync(page, "152001,168003");
        await CommandAsync(page, "152009,168022");
        await page.Keyboard.PressAsync("Escape");
        await WaitForCopyAsync(paper, lit => lit > before + 100, $"the layout shows the line drawn in model space ({before} edge pixels before it)");
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // The wheel acts on the pane under the pointer and changes nothing else; a press makes it the active one (D83).
        await paper.HoverAsync(new() { Position = Corner });
        await page.Mouse.WheelAsync(0, -240);
        await ExpectActiveAsync(page, "model");
        await paper.ClickAsync(new() { Position = Corner });
        await ExpectActiveAsync(page, Paper);
        await Pw.Expect(LayoutButton(page, Paper)).ToHaveClassAsync(new Regex(@"\bactive\b"));
        await Pw.Expect(LayoutButton(page, Model)).ToHaveClassAsync(new Regex(@"\bopen\b"));
        await WaitForCopyAsync(model, lit => lit > 0, "model space shows a copy once the layout is the active one");
        // And so does its tab.
        await Tab(page, "drawing").ClickAsync();
        await ExpectActiveAsync(page, "model");
        await LayoutButton(page, Paper).ClickAsync();
        await ExpectActiveAsync(page, Paper);
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);

        // The drawing opens again as it was left (D88).
        await page.ReloadAsync();
        await ReadyAsync(page);
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await ExpectActiveAsync(page, Paper);

        // The menu closes a pane; the one left takes over, as large as before, and with no tab.
        await BesideAsync(page, Paper);
        await ExpectActiveAsync(page, "model");
        await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
        await Pw.Expect(Tab(page, "drawing")).ToHaveCountAsync(0);
        Math.Abs((await model.BoundingBoxAsync())!.Width - whole.Width).Should().BeLessThanOrEqualTo(1, "model space has its room back");
    }

    [Fact]
    public async Task A_window_docked_beside_the_layouts_stays_as_it_is_while_one_opens_moves_and_closes()
    {
        var page = await OpenDrawingAsync("sketch-room");
        // The tools' window docked to the right of the drawing, as a user drags it there, in the arrangement the browser keeps.
        await page.WaitForFunctionAsync("() => localStorage.getItem('mercator.toolLayouts') !== null", null, new() { Timeout = Timeout });
        await page.EvaluateAsync("""
            () => {
              const layouts = JSON.parse(localStorage.getItem('mercator.toolLayouts'));
              const { root } = layouts.drawing;
              const draw = root.children.find((child) => JSON.stringify(child).includes('"draw"'));
              const rest = root.children.filter((child) => child !== draw);
              layouts.drawing.root = { kind: 'split', direction: 'horizontal', children: [...rest, draw], sizes: [0.7, 0.3] };
              localStorage.setItem('mercator.toolLayouts', JSON.stringify(layouts));
            }
            """);
        await page.ReloadAsync();
        await ReadyAsync(page);
        var model = Sketch(page, "model");
        var draw = page.Locator("[data-tool-window='draw']");
        await Pw.Expect(page.Locator(".dock-caption[data-pane='draw']")).ToBeVisibleAsync();
        var whole = (await model.BoundingBoxAsync())!.Width;
        var docked = (await draw.BoundingBoxAsync())!.X;

        // Draw stands where it did, and its tools take as many rows as they need (D93), not one row with "More". The dock
        // shares a moved pane's room first and takes the editor's sizes when the drag has ended, so this waits for them.
        async Task ExpectDrawAsItWasAsync(string when)
        {
            await Pw.Expect(draw).Not.ToHaveClassAsync(new Regex(@"\brow\b"));
            var clock = Stopwatch.StartNew();
            while (Math.Abs((await draw.BoundingBoxAsync())!.X - docked) > 6)
            {
                if (clock.ElapsedMilliseconds > Timeout)
                    throw new Xunit.Sdk.XunitException($"Draw stands where it did {when}, at {docked}, but is at {(await draw.BoundingBoxAsync())!.X}");
                await Task.Delay(50);
            }
        }

        async Task ExpectRoomBackAsync(string how)
        {
            await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
            await ExpectActiveAsync(page, "model");
            await ExpectDrawAsItWasAsync(how);
            Math.Abs((await model.BoundingBoxAsync())!.Width - whole).Should().BeLessThanOrEqualTo(2, "model space has its room back, {0}", how);
        }

        await ExpectDrawAsItWasAsync("with one layout open");
        await BesideAsync(page, Paper);
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);
        await ExpectDrawAsItWasAsync("with two layouts open");

        // Its tab moves a layout (D82): below the other, and then into its tabs.
        await DragTabAsync(page, $"sketch:{Paper}", model, "bottom");
        // Both panes in one reading: the editor's sizes follow the dock's a frame or more after the drop.
        var dropped = Stopwatch.StartNew();
        while (!await page.EvaluateAsync<bool>("""
            (paper) => {
              const box = (sketch) => document.querySelector(`[data-sketch='${sketch}']`).getBoundingClientRect();
              const above = box('model');
              const below = box(paper);
              return below.top >= above.bottom && Math.abs(below.width - above.width) <= 1;
            }
            """, Paper))
        {
            dropped.ElapsedMilliseconds.Should().BeLessThan(Timeout, "the layout was dropped below model space, and is as wide");
            await Task.Delay(50);
        }
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);
        await ExpectDrawAsItWasAsync("with one layout below the other");

        await DragTabAsync(page, $"sketch:{Paper}", model, "center");
        await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
        await Pw.Expect(Tab(page, "drawing")).ToBeVisibleAsync();
        await Pw.Expect(Tab(page, $"sketch:{Paper}")).ToBeVisibleAsync();
        await ExpectDrawAsItWasAsync("with the two as tabs");
        await Tab(page, "drawing").ClickAsync();
        await ExpectActiveAsync(page, "model");

        await BesideAsync(page, Paper);
        await ExpectRoomBackAsync("closed by the menu");

        await LayoutButton(page, Paper).ClickAsync(new() { Modifiers = [KeyboardModifier.Control] });
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);
        await LayoutButton(page, Paper).ClickAsync(new() { Modifiers = [KeyboardModifier.Control] });
        await ExpectRoomBackAsync("closed by Ctrl+click");

        // The dock closes this one itself, and the editor gives the sizes back after it.
        await BesideAsync(page, Paper);
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);
        await Close(page, $"sketch:{Paper}").ClickAsync();
        await ExpectRoomBackAsync("closed by its tab's ×");
    }

    /// <summary>
    /// D82: a tab's × closes its layout, the active one too. Delete on a tab closes it as well, but not while shapes are
    /// selected: the dock did both with one press at first (mintplayer-ng-bootstrap#489).
    /// </summary>
    [Fact]
    public async Task A_layouts_tab_closes_it_and_Delete_on_it_erases_the_selection_first()
    {
        var page = await OpenDrawingAsync("sketch-close");
        await Pw.Expect(Close(page, "drawing")).ToHaveCountAsync(0);

        // The active one closes, and the other takes over.
        await BesideAsync(page, Paper);
        await Tab(page, $"sketch:{Paper}").ClickAsync();
        await ExpectActiveAsync(page, Paper);
        await Close(page, $"sketch:{Paper}").ClickAsync();
        await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
        await ExpectActiveAsync(page, "model");
        // The one left can't close: its tab is gone, with its ×.
        await Pw.Expect(Tab(page, "drawing")).ToHaveCountAsync(0);

        // Delete on the focused tab erases what is selected, and the layout stays.
        await BesideAsync(page, Paper);
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);
        await Tab(page, "drawing").ClickAsync();
        await Pw.Expect(Tab(page, "drawing")).ToBeFocusedAsync();
        await Pw.Expect(page.Locator("[data-viewer-canvas]")).ToHaveAttributeAsync("data-viewer-snaps", "ready", new() { Timeout = Timeout });
        var selected = page.Locator("[data-viewer-selected]");
        await page.Keyboard.PressAsync("Control+a");
        await Pw.Expect(selected).Not.ToHaveCountAsync(0);
        await page.Keyboard.PressAsync("Delete");
        await Pw.Expect(selected).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await Pw.Expect(Shown(page)).ToHaveCountAsync(2);
        await Pw.Expect(Tab(page, "drawing")).ToBeFocusedAsync();

        // With nothing selected the key is the tab's.
        await page.Keyboard.PressAsync("Delete");
        await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
        await ExpectActiveAsync(page, Paper);

        // Model space opens again by its button.
        await LayoutButton(page, Model).ClickAsync();
        await ExpectActiveAsync(page, "model");
    }

    [Fact]
    public async Task A_command_stays_with_the_sketch_it_was_given_a_point_in_and_a_button_swaps_one_pane()
    {
        var page = await OpenDrawingAsync("sketch-commands");
        var paper = Sketch(page, Paper);

        // A button shows its layout in the one pane there is (D81), as it did before there were panes.
        await LayoutButton(page, Paper).ClickAsync();
        await ExpectActiveAsync(page, Paper);
        await Pw.Expect(Shown(page)).ToHaveCountAsync(1);
        await Pw.Expect(Tab(page, $"sketch:{Paper}")).ToHaveCountAsync(0);
        await LayoutButton(page, Model).ClickAsync();
        await ExpectActiveAsync(page, "model");

        // Ctrl+click opens it beside instead.
        await LayoutButton(page, Paper).ClickAsync(new() { Modifiers = [KeyboardModifier.Control] });
        await Pw.Expect(paper).ToBeVisibleAsync(new() { Timeout = Timeout });
        await ExpectActiveAsync(page, "model");

        // LINE was given a point in model space (D84): a press in the layout says so, and changes nothing.
        await CommandAsync(page, "L");
        await CommandAsync(page, "152001,168003");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await Pw.Expect(prompt).ToContainTextAsync("Next point");
        await paper.ClickAsync(new() { Position = Corner });
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("This command runs in the layout \"Model\"", new() { Timeout = Timeout });
        await ExpectActiveAsync(page, "model");
        await Pw.Expect(prompt).ToContainTextAsync("Next point");
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).Not.ToContainTextAsync("Next point");

        // Given nothing yet, it goes along: the press is its first point, in the layout, and the line is drawn there.
        var before = await WaitForCopyAsync(paper, lit => lit > 0, "the layout shows model space through its viewport");
        await CommandAsync(page, "L");
        await Pw.Expect(prompt).ToContainTextAsync("First point");
        await paper.ClickAsync(new() { Position = Corner });
        await ExpectActiveAsync(page, Paper);
        await Pw.Expect(prompt).ToContainTextAsync("Next point");
        // Above the sheet: a press on its edge would hold the point there, and the first Escape only lets go of that.
        await paper.ClickAsync(new() { Position = new() { X = 70, Y = 30 } });
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(prompt).Not.ToContainTextAsync("Next point");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await LayoutButton(page, Model).ClickAsync();
        await ExpectActiveAsync(page, "model");
        await WaitForCopyAsync(paper, lit => lit > before + 20, $"the layout has the line of 40 pixels ({before} edge pixels before it)");
    }
}

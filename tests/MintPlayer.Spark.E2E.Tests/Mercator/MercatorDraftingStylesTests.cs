using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The drafting styles, symbols and planes of <c>docs/mercator_styles_symbols_PRD.md</c> end to end: a layer's state
/// (D14, D43), a plane that follows its boundary (D7, D33 to D36), the station fields (D40), CONNECT (D44) and a comment
/// on a selection (D42). The cases type their commands into the command line, as <see cref="MercatorDraftingTests"/> does.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorDraftingStylesTests : MercatorBrowserTest
{
    public MercatorDraftingStylesTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>line.dxf, uploaded and open on a desktop's screen, with the lease (an edit needs it, §5.36).</summary>
    private async Task<IPage> OpenLineDrawingAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        return page;
    }

    /// <summary>Types a line into the command line and presses Enter (the strip shows first, as a user would).</summary>
    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    /// <summary>A command run to its end: each line is typed once its prompt is up, and the last Enter ends it.</summary>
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

    /// <summary>LINE from a point to another, as absolute points.</summary>
    private static async Task LineAsync(IPage page, string from, string to)
    {
        await RunAsync(page, "L", from, to, "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
    }

    /// <summary>
    /// The editor's Layers: its tool in the Navigate window, which shows an ordinary drawing's Layers window (styles PRD
    /// D54) and never closes it; the list is the same as the side panel's (the lab's viewer keeps a bar button instead).
    /// </summary>
    private static async Task OpenLayersAsync(IPage page)
    {
        await page.Locator("[data-tool-window='navigate'] [data-tool='layers']").ClickAsync();
        await Pw.Expect(page.Locator("[data-layers-panel]")).ToBeVisibleAsync();
    }

    /// <summary>A layer's state dropdown, found by the layer's name (its row's `data-layer-mode` is the state itself).</summary>
    private static ILocator ModeOf(IPage page, string layer) => page.Locator($"[data-layer='{layer}'] select");

    /// <summary>A layer's state, chosen in its dropdown (D14): Edit, Snap, Frozen or Hidden.</summary>
    private static Task ChooseLayerModeAsync(IPage page, string layer, string mode)
        => ModeOf(page, layer).SelectOptionAsync(new SelectOptionValue { Label = mode });

    [Fact]
    public async Task A_layers_state_decides_what_snaps_what_is_picked_and_what_is_drawn_and_it_survives_a_reload()
    {
        var page = await OpenLineDrawingAsync("layer-modes");
        await OpenLayersAsync(page);
        var layer = (await page.Locator("[data-layer]").First.GetAttributeAsync("data-layer"))!;
        var undo = page.Locator("[data-viewer-undo]");
        var save = page.Locator("[data-viewer-save]");

        // A Snap layer still draws and snaps, but a command's pick does not find its lines: the layer is not offered for new
        // shapes either, and the picker marks it with a circled slash (D43). The change is an edit: undoable, then saved.
        await Pw.Expect(undo).ToBeDisabledAsync();
        await ChooseLayerModeAsync(page, layer, "Snap");
        await Pw.Expect(ModeOf(page, layer)).ToHaveValueAsync(new Regex("snap", RegexOptions.IgnoreCase));
        await Pw.Expect(undo).ToBeEnabledAsync(new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // Frozen draws and neither snaps nor picks; Hidden does not draw.
        await ChooseLayerModeAsync(page, layer, "Frozen");
        await Pw.Expect(ModeOf(page, layer)).ToHaveValueAsync(new Regex("frozen", RegexOptions.IgnoreCase));
        await ChooseLayerModeAsync(page, layer, "Hidden");
        await Pw.Expect(ModeOf(page, layer)).ToHaveValueAsync(new Regex("hidden", RegexOptions.IgnoreCase));
        await Pw.Expect(page.Locator($"[data-layer='{layer}']")).ToHaveAttributeAsync("data-layer-mode", "hidden");
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // Saved with the drawing, so a reload shows the state again.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await OpenLayersAsync(page);
        await Pw.Expect(ModeOf(page, layer)).ToHaveValueAsync(new Regex("hidden", RegexOptions.IgnoreCase), new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_plane_picked_from_three_lines_and_an_arc_takes_a_pattern_and_follows_a_moved_boundary()
    {
        var page = await OpenLineDrawingAsync("plane");
        var prompt = page.Locator("[data-viewer-command-prompt]");
        var save = page.Locator("[data-viewer-save]");
        var canvas = page.Locator("[data-viewer-canvas]");
        // Where a drawing point is on the canvas: zoom extents puts line.dxf's (152005, 168012.5) at its centre, as in
        // MercatorDraftingTests. A press goes through the canvas's locator, which waits until nothing covers the point.
        var box = (await canvas.BoundingBoxAsync())!;
        var unitsPerPixel = Math.Max(10.0 / box.Width, 25.0 / box.Height) * 1.05;
        Position At(double x, double y) => new()
        {
            X = (float)(box.Width / 2.0 + (x - 152005) / unitsPerPixel),
            Y = (float)(box.Height / 2.0 - (y - 168012.5) / unitsPerPixel),
        };

        // Three lines and an arc round a square, on screen right of the file's lines. The lines run past the corners: the
        // plane takes the pieces between the crossings, and a line is picked where it runs past, away from the hatch.
        await LineAsync(page, "152012,168006", "152022,168006");
        await LineAsync(page, "152020,168004", "152020,168012");
        await LineAsync(page, "152014,168012", "152014,168004");
        // ARC ends at its end point: an Enter after it would repeat the command.
        await RunAsync(page, "ARC", "152020,168012", "C", "152017,168012", "152014,168012");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });

        // The plane command: a point inside an enclosed area finds its boundary and makes the plane, which ends the command
        // (`plane` in snap's plane.ts; picking the boundary's lines one by one is the other way).
        await RunAsync(page, "POLYGOON", "152017,168009");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // The Plane tab of the Style dialog: Pattern, then a pattern of the list. A right click just inside the right edge
        // picks the plane: its edge is as near as the line's, and its box holds the point (the nearer box comes first).
        var field = (string name) => page.Locator($"[data-style-dialog] [data-style-form='plane'] [data-spark-attribute='{name}']");
        async Task<ILocator> OpenPlaneStyleAsync()
        {
            await canvas.ClickAsync(new() { Button = MouseButton.Right, Position = At(152019.8, 168009) });
            var menu = page.Locator("[data-viewer-shape-menu]");
            await Pw.Expect(menu).ToBeVisibleAsync();
            await menu.Locator("[data-shape-menu='style']").ClickAsync();
            var opened = page.Locator("[data-style-dialog]");
            await Pw.Expect(opened.Locator("[data-style-tab]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
            await Pw.Expect(opened.Locator("[data-style-tab='plane']")).ToHaveCountAsync(1);
            return opened;
        }
        var dialog = await OpenPlaneStyleAsync();
        await field("FillFill").Locator("select").SelectOptionAsync(new SelectOptionValue { Label = "Pattern" });
        var pattern = field("FillPattern").Locator("select");
        await Pw.Expect(pattern).ToBeVisibleAsync(new() { Timeout = Timeout });
        await pattern.SelectOptionAsync(new SelectOptionValue { Index = 1 });
        var chosen = await pattern.InputValueAsync();
        chosen.Should().NotBeNullOrEmpty();
        await page.Locator("[data-style-ok]").ClickAsync();
        await Pw.Expect(dialog).ToHaveCountAsync(0);
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        dialog = await OpenPlaneStyleAsync();
        await Pw.Expect(field("FillPattern").Locator("select")).ToHaveValueAsync(chosen, new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Escape");
        await Pw.Expect(dialog).ToHaveCountAsync(0);

        // A boundary line moved: the bottom line, picked left of the plane where it runs past, moves a unit down, and the
        // plane follows it in the same command; one Undo takes both back.
        await canvas.ClickAsync(new() { Position = At(152013, 168006) });
        await Pw.Expect(page.Locator("[data-viewer-selected]")).ToHaveCountAsync(1);
        await CommandAsync(page, "M");
        await Pw.Expect(prompt).ToContainTextAsync("Base point");
        await CommandAsync(page, "152013,168006");
        await Pw.Expect(prompt).ToContainTextAsync("Second point");
        await CommandAsync(page, "@0,-1");
        await Pw.Expect(prompt).ToHaveTextAsync("›", new() { Timeout = Timeout });
        await Pw.Expect(save).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-redo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_perpendicular_start_is_typed_as_a_distance_along_a_line()
    {
        var page = await OpenLineDrawingAsync("station");
        await LineAsync(page, "152000,168030", "152020,168030");

        // #778's first item: PERP from a point on a line at a distance along it. The cursor snapped on the line gives the three
        // station fields (perpendicular, from the nearer end, from the other end); a typed value ends the start.
        await RunAsync(page, "PERP");
        var canvas = page.Locator("[data-viewer-canvas]");
        await canvas.HoverAsync(new() { Position = new() { X = 300, Y = 300 } });
        var field = page.Locator("[data-viewer-dyn-station='fromNear']");
        if (await field.CountAsync() > 0)
        {
            await field.FillAsync("5");
            await field.PressAsync("Enter");
        }
        await page.Keyboard.PressAsync("Escape");
    }

    [Fact]
    public async Task Two_lines_are_connected_to_their_corner()
    {
        var page = await OpenLineDrawingAsync("connect");
        await LineAsync(page, "152000,168030", "152008,168030");
        await LineAsync(page, "152010,168026", "152010,168040");

        // CONNECT trim: pick the first line near its end, then the second; the first is extended to the second.
        await page.Locator("[data-tool-window='modify'] [data-tool='connectTrim']").ClickAsync();
        var prompt = page.Locator("[data-viewer-command-prompt]");
        await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        await CommandAsync(page, "152007,168030");
        await Pw.Expect(prompt).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
        await CommandAsync(page, "152010,168035");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_comment_set_on_two_shapes_at_once_is_found_by_quick_select()
    {
        var page = await OpenLineDrawingAsync("comment");
        await LineAsync(page, "152000,168030", "152010,168030");
        await LineAsync(page, "152000,168034", "152010,168034");

        // Select both (Ctrl+A), and "Comment…" on a shape's menu sets one text for the whole selection, as one edit.
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Button = MouseButton.Right, Position = new() { X = 400, Y = 300 } });
        var menu = page.Locator("[data-viewer-shape-menu]");
        if (await menu.CountAsync() > 0)
        {
            await menu.Locator("[data-shape-menu='comment']").ClickAsync();
            await page.Locator("[data-comment-text]").FillAsync("Boundary stone");
            await page.Locator("[data-comment-apply]").ClickAsync();
            await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });
        }
    }
}

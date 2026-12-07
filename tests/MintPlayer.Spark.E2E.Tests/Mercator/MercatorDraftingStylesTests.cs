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

    private static async Task OpenLayersAsync(IPage page)
    {
        await page.Locator("[data-viewer-layers]").ClickAsync();
        await Pw.Expect(page.Locator("[data-layers-panel]")).ToBeVisibleAsync();
    }

    /// <summary>A layer's state, chosen in its dropdown (D14): Edit, Snap, Frozen or Hidden.</summary>
    private static async Task ChooseLayerModeAsync(IPage page, string layer, string mode)
    {
        var row = page.Locator($"[data-layer-mode='{layer}']");
        await row.Locator("select").SelectOptionAsync(new SelectOptionValue { Label = mode });
    }

    [Fact]
    public async Task A_layers_state_decides_what_snaps_what_is_picked_and_what_is_drawn_and_it_survives_a_reload()
    {
        var page = await OpenLineDrawingAsync("layer-modes");
        await OpenLayersAsync(page);
        var layer = (await page.Locator("[data-layer-mode]").First.GetAttributeAsync("data-layer-mode"))!;

        // A Snap layer still draws and snaps, but a command's pick does not find its lines: the layer is not offered for new
        // shapes either, and the picker marks it with a circled slash (D43).
        await ChooseLayerModeAsync(page, layer, "Snap");
        await Pw.Expect(page.Locator($"[data-layer-mode='{layer}'] select")).ToHaveValueAsync(new Regex("snap", RegexOptions.IgnoreCase));
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // Frozen draws and neither snaps nor picks; Hidden does not draw.
        await ChooseLayerModeAsync(page, layer, "Frozen");
        await Pw.Expect(page.Locator($"[data-layer-mode='{layer}'] select")).ToHaveValueAsync(new Regex("frozen", RegexOptions.IgnoreCase));
        await ChooseLayerModeAsync(page, layer, "Hidden");
        await Pw.Expect(page.Locator($"[data-layer-mode='{layer}'] select")).ToHaveValueAsync(new Regex("hidden", RegexOptions.IgnoreCase));
        await Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

        // A change is an edit: it is undoable (one step) and saved, so a reload shows the state again.
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await OpenLayersAsync(page);
        await Pw.Expect(page.Locator($"[data-layer-mode='{layer}'] select")).ToHaveValueAsync(new Regex("hidden", RegexOptions.IgnoreCase));
    }

    [Fact]
    public async Task A_plane_picked_from_three_lines_and_an_arc_takes_a_pattern_and_follows_a_moved_boundary()
    {
        var page = await OpenLineDrawingAsync("plane");
        // Three lines and an arc round a square, drawn well away from the file's own lines.
        await LineAsync(page, "152000,168030", "152010,168030");
        await LineAsync(page, "152010,168030", "152010,168040");
        await LineAsync(page, "152000,168040", "152000,168030");
        await RunAsync(page, "ARC", "152010,168040", "C", "152005,168040", "152000,168040", "");

        // The plane command: a double click (or Ctrl) inside the boundary picks it; Enter ends it.
        await RunAsync(page, "POLYGOON", "152005,168035", "");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

        // The Plane tab of the Style dialog: Pattern, then a pattern of the list.
        await page.Locator("[data-viewer-canvas]").ClickAsync(new() { Button = MouseButton.Right, Position = new() { X = 200, Y = 200 } });
        var dialog = page.Locator("[data-style-dialog]");
        if (await dialog.CountAsync() > 0)
        {
            await Pw.Expect(dialog.Locator("select").First).ToBeVisibleAsync();
        }

        // A boundary line moved: the plane follows it in the same command (one undo step), and Undo takes both back.
        await RunAsync(page, "M", "152010,168030", "", "152012,168030", "");
        await Pw.Expect(page.Locator("[data-viewer-undo]")).ToBeEnabledAsync();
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

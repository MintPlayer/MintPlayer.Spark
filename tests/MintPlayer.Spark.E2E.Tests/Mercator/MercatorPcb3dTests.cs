using System.Buffers.Binary;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The board in 3D end to end (<c>docs/mercator_pcb_PRD.md</c> §5.10 T8). A part from the wizard goes on the sheet and on the board, the
/// board gets its edge; BOARD3D opens the 3D window, whose PNG is a drawn picture and whose <c>.glb</c> is a binary glTF with meshes; the
/// mask's colour chosen there stays in the design. A camera is placed there too, and images are made of it (<c>docs/mercator_3d_views_PRD.md</c>
/// M1), and the board is cut open, in the window and in a camera's picture (M3, D34): in software here, as WebGL is.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcb3dTests : MercatorBrowserTest
{
    private const string Component = "E2E 3D resistor";

    public MercatorPcb3dTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static Task AskingAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static ILocator LayoutTab(IPage page, string name)
        => page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });

    private static async Task AnswerAsync(IPage page, params string[] lines)
    {
        foreach (var line in lines)
        {
            await AskingAsync(page);
            await CommandAsync(page, line);
        }
        await IdleAsync(page);
    }

    /// <summary>A design with one part on a board of 40 by 30 mm, and its 3D window with the board drawn.</summary>
    private async Task<(IPage Page, ILocator Window)> OpenBoardIn3dAsync(string user)
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], user)).Page;

        await page.GotoAsync("/query/my-components");
        await ClickInActionBarAsync(page, "[data-pcb-new-open]");
        await Pw.Expect(page.Locator("[data-pcb-new]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-new-name]").FillAsync(Component);
        var create = page.Locator("[data-pcb-new-create]");
        await Pw.Expect(create).ToBeEnabledAsync(new() { Timeout = Timeout });
        await create.ClickAsync();
        await page.WaitForURLAsync(new Regex("/po/pcbcomponent/", RegexOptions.IgnoreCase), new() { Timeout = Timeout });

        await page.GotoAsync("/query/my-pcb-designs");
        await RunActionAsync(page, "NewPcbDesign");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await LayoutTab(page, "Sheet 1").ClickAsync();
        await WaitForViewerAsync(page);
        await PlacePartAsync(page, Component);
        await AnswerAsync(page, "100,100", "");
        await SavedAsync(page);

        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "PLACEBOARD");
        await AnswerAsync(page, "20.32,20.32");
        await SavedAsync(page);
        await CommandAsync(page, "OUTLINE");
        await AnswerAsync(page, "0,0", "40,30");
        await SavedAsync(page);

        // T7: the window, with the board read and drawn.
        await CommandAsync(page, "BOARD3D");
        var window = page.Locator("[data-tool-window='board3d'] [data-pcb-board3d]");
        await Pw.Expect(window).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(window).ToHaveAttributeAsync("data-pcb-board3d-drawn", "", new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-stage3d-unsupported]")).ToHaveCountAsync(0);
        return (page, window);
    }

    [Fact]
    public async Task A_camera_placed_in_the_3D_window_makes_a_PNG_a_JPEG_and_an_icon_again_after_a_reload()
    {
        var (page, window) = await OpenBoardIn3dAsync("pcb-camera");

        // From here, and through it at once: the window darkens what is outside its frame.
        var here = window.Locator("[data-camera-here]");
        await Pw.Expect(here).ToBeEnabledAsync(new() { Timeout = Timeout });
        await here.ClickAsync();
        await Pw.Expect(window.Locator("[data-stage3d-frame]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await window.Locator("[data-camera-frame] select").SelectOptionAsync(new SelectOptionValue { Label = "Social preview (1280 × 640)" });
        await Pw.Expect(window.Locator("[data-camera-width]")).ToHaveValueAsync("1280", new() { Timeout = Timeout });
        var name = window.Locator("[data-camera-name]");
        await name.FillAsync("Front");
        await name.PressAsync("Tab");

        // Left again, it is seen from outside while marks are on (3D views PRD D35): Fit steps back for it, and its name stands beside it.
        await window.Locator("[data-camera-list-toggle]").ClickAsync();
        await window.Locator("[data-camera='Front'] [data-camera-look]").ClickAsync();
        await Pw.Expect(window.Locator("[data-stage3d-frame]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await window.Locator("[data-camera-list-toggle]").ClickAsync();
        await window.Locator("[data-marks] input").ClickAsync();
        await Pw.Expect(window.Locator("[data-camera-named]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await window.Locator("[data-marks] input").ClickAsync();
        await window.Locator("[data-stage3d-fit]").ClickAsync();
        await window.Locator("[data-stage3d-canvas]").ScrollIntoViewIfNeededAsync();
        await Pw.Expect(window.Locator("[data-camera-named='Front']")).ToBeInViewportAsync(new() { Timeout = Timeout });

        // Its images, from the button beside it. The first export takes the camera, in the camera's own size.
        await window.Locator("[data-camera-exports]").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await NewExportAsync(page, "PNG at sizes");
        await Pw.Expect(page.Locator("[data-image-row-width]")).ToHaveValueAsync("1280", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-image-row-height]")).ToHaveValueAsync("640", new() { Timeout = Timeout });
        var (pngName, png) = await ExportOneFileAsync(page);
        pngName.Should().EndWith("-1280x640.png");
        png[25].Should().Be(6, "its colour type is RGBA");
        var picture = await LookAtAsync(page, png, "image/png");
        (picture.Width, picture.Height).Should().Be((1280, 640));
        picture.Corner.Should().Be(0, "there is nothing behind the board");
        picture.Opaque.Should().BeGreaterThan(1280 * 640 / 50, "the board is in the picture");
        picture.Colours.Should().BeGreaterThan(8, "it is drawn with its copper, its part and the light on them");

        // A JPEG has no transparency: white is behind it.
        await NewExportAsync(page, "JPEG at sizes");
        var (jpegName, jpeg) = await ExportOneFileAsync(page);
        jpegName.Should().EndWith("-1280x640.jpg");
        jpeg.AsSpan(0, 2).ToArray().Should().Equal(new byte[] { 0xFF, 0xD8 }, "a JPEG starts with this");
        var photo = await LookAtAsync(page, jpeg, "image/jpeg");
        (photo.Width, photo.Height, photo.Opaque).Should().Be((1280, 640, 1280 * 640));

        // The icon, with everything saved before the page is opened again.
        await page.RunAndWaitForResponseAsync(
            () => NewExportAsync(page, "Icon (.ico)"),
            response => response.Url.EndsWith("/image-setup") && response.Request.Method == "PUT" && response.Ok,
            new() { Timeout = Timeout });
        var (iconName, icon) = await ExportOneFileAsync(page);
        iconName.Should().EndWith(".ico");
        // Its one image, of 32 pixels, with an alpha channel; the corner is the first pixel of the last row, since a BMP runs bottom up.
        BinaryPrimitives.ReadUInt16LittleEndian(icon.AsSpan(4)).Should().Be(1);
        icon[6].Should().Be(32);
        var bitmap = icon.AsSpan(BinaryPrimitives.ReadInt32LittleEndian(icon.AsSpan(18)) + 40, 32 * 32 * 4).ToArray();
        bitmap[(31 * 32 * 4) + 3].Should().Be(0, "the icon's corner is transparent");
        // The frame is twice as wide as it is high, so the board takes some 40 of the 1024 pixels, and its edges are half transparent.
        Enumerable.Range(0, 32 * 32).Count(i => bitmap[(i * 4) + 3] == 255).Should().BeGreaterThan(5, "the board is in the icon");

        // Opened again, the first export makes the same picture, without a word about the 3D window.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await OpenImagesAsync(page);
        await Pw.Expect(page.Locator("[data-image-export-pick] option")).ToHaveCountAsync(3, new() { Timeout = Timeout });
        var (againName, again) = await ExportOneFileAsync(page);
        againName.Should().Be(pngName);
        again.Should().Equal(png, "the same camera of the same board makes the same picture");
    }

    [Fact]
    public async Task A_board_is_cut_open_in_its_window_and_in_a_cameras_picture_and_stays_so_after_a_reload()
    {
        var (page, window) = await OpenBoardIn3dAsync("pcb-cut");

        // A level plane through the middle. Its handle is in the middle of the window then, and moves it up.
        await CutThroughTheMiddleAsync(window, "level");
        await Pw.Expect(window.Locator("[data-cut='plane']")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-cut-field='tilt']")).ToHaveValueAsync("0");
        var position = window.Locator("[data-cut-field='position']");
        var middle = await NumberInAsync(position);
        var canvas = window.Locator("[data-stage3d-canvas]");
        await canvas.ScrollIntoViewIfNeededAsync();
        var box = (await canvas.BoundingBoxAsync())!;
        var (x, y) = (box.X + (box.Width / 2), box.Y + (box.Height / 2));
        await page.Mouse.MoveAsync(x, y);
        await page.Mouse.DownAsync();
        await page.Mouse.MoveAsync(x, y - 30, new() { Steps = 6 });
        await page.Mouse.UpAsync();
        await Pw.Expect(position).Not.ToHaveValueAsync(middle.ToString(CultureInfo.InvariantCulture), new() { Timeout = Timeout });
        var moved = await NumberInAsync(position);
        moved.Should().BeGreaterThan(middle, "it was dragged up");

        // With the cuts off for a moment, a camera sees the whole board.
        await window.Locator("[data-cut-off]").ClickAsync();
        var here = window.Locator("[data-camera-here]");
        await Pw.Expect(here).ToBeEnabledAsync(new() { Timeout = Timeout });
        await here.ClickAsync();
        await Pw.Expect(window.Locator("[data-stage3d-frame]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-cut]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await window.Locator("[data-camera-exports]").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await NewExportAsync(page, "PNG at sizes");
        var (_, whole) = await ExportOneFileAsync(page);
        await page.Locator("[data-plot-close]").ClickAsync();
        await Pw.Expect(page.Locator("[data-plot]")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // A cut made while looking through the camera is the camera's. An earlier save can still be on its way, so it is the one with a plane.
        await page.RunAndWaitForResponseAsync(
            () => CutThroughTheMiddleAsync(window, "front"),
            response => response.Url.EndsWith("/image-setup") && response.Request.Method == "PUT" && response.Ok
                && response.Request.PostData?.Contains("\"normal\":{") == true,
            new() { Timeout = Timeout });
        await window.Locator("[data-camera-exports]").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        var (_, cut) = await ExportOneFileAsync(page);
        var (all, open) = (await LookAtAsync(page, whole, "image/png"), await LookAtAsync(page, cut, "image/png"));
        open.Corner.Should().Be(0, "there is nothing behind the board");
        open.Opaque.Should().BeInRange(all.Opaque / 5, all.Opaque * 4 / 5, "the half in front of the plane is gone, and the plane's handle isn't in the picture");

        // Both are there again: the camera's in its picture, and the window's own in the window.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await OpenImagesAsync(page);
        await Pw.Expect(page.Locator("[data-image-export-pick] option")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        var (_, again) = await ExportOneFileAsync(page);
        again.Should().Equal(cut, "the same cut of the same board makes the same picture");
        await page.Locator("[data-plot-close]").ClickAsync();
        if (await window.CountAsync() == 0)
        {
            await CommandAsync(page, "BOARD3D");
        }
        await Pw.Expect(window).ToHaveAttributeAsync("data-pcb-board3d-drawn", "", new() { Timeout = Timeout });
        await window.Locator("[data-cut='plane']").ClickAsync(new() { Timeout = Timeout });
        (await NumberInAsync(position)).Should().Be(moved);
    }

    [Fact]
    public async Task A_kept_section_and_a_kept_view_are_there_after_a_reload_and_the_view_gives_a_picture_at_its_scale()
    {
        var (page, window) = await OpenBoardIn3dAsync("pcb-view");

        // A section with a name (3D views PRD D36), marked in the window until marks are off (D35).
        await CutThroughTheMiddleAsync(window, "front");
        await window.Locator("[data-cut-keep]").ClickAsync(new() { Timeout = Timeout });
        var name = window.Locator("[data-section-name]");
        await name.FillAsync("Middle");
        await name.PressAsync("Tab");
        var mark = window.Locator("[data-cut-named='Middle']");
        await Pw.Expect(mark).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await window.Locator("[data-marks] input").ClickAsync();
        await Pw.Expect(mark).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await window.Locator("[data-marks] input").ClickAsync();
        await Pw.Expect(mark).ToHaveCountAsync(1, new() { Timeout = Timeout });

        // The whole board of 40 by 30 mm from above, at 10 pixels a millimetre (D38).
        await window.Locator("[data-cut-off]").ClickAsync();
        await window.Locator("[data-stage3d-view='top']").ClickAsync();
        await window.Locator("[data-view-keep]").ClickAsync();
        await window.Locator("[data-view-list-toggle]").ClickAsync(new() { Timeout = Timeout });
        // The save that has the scale, since an earlier one can still be on its way.
        await page.RunAndWaitForResponseAsync(
            async () =>
            {
                var scale = window.Locator("[data-view-scale]");
                await scale.FillAsync("10");
                await scale.PressAsync("Tab");
            },
            response => response.Url.EndsWith("/image-setup") && response.Request.Method == "PUT" && response.Ok
                && response.Request.PostData?.Contains("\"scale\":10") == true,
            new() { Timeout = Timeout });
        await window.Locator("[data-view-exports]").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await NewExportAsync(page, "PNG at sizes");
        var (_, png) = await ExportOneFileAsync(page);
        var picture = await LookAtAsync(page, png, "image/png");
        (picture.Width, picture.Height, picture.Corner).Should().Be((1920, 1080, 0));
        picture.Opaque.Should().BeInRange(400 * 300 * 97 / 100, 400 * 300 * 101 / 100, "the board is 400 by 300 pixels, but for its holes");
        await page.Locator("[data-plot-close]").ClickAsync();

        // The section is there again by its name, still off, and the view with its scale.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        if (await window.CountAsync() == 0)
        {
            await CommandAsync(page, "BOARD3D");
        }
        await Pw.Expect(window).ToHaveAttributeAsync("data-pcb-board3d-drawn", "", new() { Timeout = Timeout });
        await Pw.Expect(mark).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await window.Locator("[data-view-list-toggle]").ClickAsync(new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-view-scale]")).ToHaveValueAsync("10", new() { Timeout = Timeout });
    }

    private static async Task CutThroughTheMiddleAsync(ILocator window, string seenFrom)
    {
        await window.Locator("[data-cut-section]").ClickAsync();
        await window.Locator($"[data-cut-middle='{seenFrom}']").ClickAsync();
        await Pw.Expect(window.Locator("[data-cut-settings]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    private static async Task<double> NumberInAsync(ILocator field)
        => double.Parse(await field.InputValueAsync(), CultureInfo.InvariantCulture);

    [Fact]
    public async Task BOARD3D_shows_the_board_drawn_and_exports_it_as_a_PNG_and_a_GLB()
    {
        var (page, window) = await OpenBoardIn3dAsync("pcb-3d");

        // The view as PNG: a drawn picture has many colours (the board, its copper and the shading), an empty one has one.
        var png = await page.RunAndWaitForDownloadAsync(() => window.Locator("[data-stage3d-png]").ClickAsync(), new() { Timeout = Timeout });
        png.SuggestedFilename.Should().EndWith(".png");
        var picture = await File.ReadAllBytesAsync(await png.PathAsync());
        (await LookAtAsync(page, picture, "image/png")).Colours.Should().BeGreaterThan(8, "the canvas shows the board, not only its background");

        // The board as .glb: a binary glTF, its JSON chunk naming meshes.
        var glb = await page.RunAndWaitForDownloadAsync(() => window.Locator("[data-stage3d-glb]").ClickAsync(), new() { Timeout = Timeout });
        glb.SuggestedFilename.Should().EndWith(".glb");
        var bytes = await File.ReadAllBytesAsync(await glb.PathAsync());
        Encoding.ASCII.GetString(bytes, 0, 4).Should().Be("glTF");
        var jsonLength = BitConverter.ToInt32(bytes, 12);
        Encoding.UTF8.GetString(bytes, 20, jsonLength).Should().Contain("\"meshes\"");

        // The mask's colour: a step of the design, which the window reads back after the edit. The select's values are Angular's own
        // ("1: red"), so the colour is chosen by its label, and read back as the value's end.
        var mask = window.Locator("[data-pcb-board3d-mask] select");
        await mask.SelectOptionAsync(new SelectOptionValue { Label = "Red" });
        await SavedAsync(page);
        await Pw.Expect(mask).ToHaveValueAsync(new Regex(": red$"), new() { Timeout = Timeout });
    }
}

using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// An ordinary drawing in 3D end to end (<c>docs/mercator_3d_views_PRD.md</c> D24): VIEW3D opens its window, the ends of the height
/// colours are those of its survey points and follow an edit, and a camera placed there makes the same picture again after a reload,
/// when the window isn't open. In software here, as WebGL is.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorDrawing3dTests : MercatorBrowserTest
{
    public MercatorDrawing3dTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    [Fact]
    public async Task A_survey_stands_in_3D_follows_an_edit_and_gives_a_camera_the_same_picture_after_a_reload()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "drawing-3d");
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await RunAsync(page, "PO", "152002,168005,40", "152008,168009,42", "");
        await SavedAsync(page);

        await CommandAsync(page, "VIEW3D");
        var window = page.Locator("[data-tool-window='drawing3d'] [data-drawing3d]");
        await Pw.Expect(window).ToHaveAttributeAsync("data-drawing3d-done", "", new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-stage3d-drawn]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-stage3d-unsupported], [data-drawing3d-failed]")).ToHaveCountAsync(0);

        // In colour, from the lowest point to the highest. The file's own lines lie at 0, which counts as having no height.
        await window.Locator("[data-drawing3d-by-height] input").ClickAsync();
        await Pw.Expect(window.Locator("[data-drawing3d-low]")).ToHaveTextAsync("40.00", new() { Timeout = Timeout });
        await Pw.Expect(window.Locator("[data-drawing3d-high]")).ToHaveTextAsync("42.00", new() { Timeout = Timeout });

        // A higher point is in it as soon as it is drawn.
        await RunAsync(page, "PO", "152005,168010,50", "");
        await Pw.Expect(window.Locator("[data-drawing3d-high]")).ToHaveTextAsync("50.00", new() { Timeout = Timeout });
        await SavedAsync(page);

        // So is a wall of one 3D face (D25): two of its corners stand right above the other two.
        await RunAsync(page, "FACE3D", "152002,168005,40", "152008,168005,40", "152008,168005,60", "152002,168005,60");
        await Pw.Expect(window.Locator("[data-drawing3d-high]")).ToHaveTextAsync("60.00", new() { Timeout = Timeout });
        await SavedAsync(page);

        // A camera from here, and a picture of it.
        var here = window.Locator("[data-camera-here]");
        await Pw.Expect(here).ToBeEnabledAsync(new() { Timeout = Timeout });
        await here.ClickAsync();
        await Pw.Expect(window.Locator("[data-stage3d-frame]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await window.Locator("[data-camera-exports]").ClickAsync();
        await Pw.Expect(page.Locator("[data-image-export]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.RunAndWaitForResponseAsync(
            () => NewExportAsync(page, "PNG at sizes"),
            response => response.Url.EndsWith("/image-setup") && response.Request.Method == "PUT" && response.Ok,
            new() { Timeout = Timeout });
        var (name, png) = await ExportOneFileAsync(page);
        var picture = await LookAtAsync(page, png, "image/png");
        picture.Corner.Should().Be(0, "there is nothing behind the drawing");
        picture.Colours.Should().BeGreaterThan(3, "the lines and the points are in it, each point in the colour of its height");

        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await OpenImagesAsync(page);
        await Pw.Expect(page.Locator("[data-image-export-pick] option")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        var (againName, again) = await ExportOneFileAsync(page);
        againName.Should().Be(name);
        // Not to the bit: what was drawn before the reload was still an edit, counted from another origin than the drawing's own cells,
        // so the last digit is rounded otherwise. One pixel of the two million was one step of 255 off for it.
        var difference = await DifferenceAsync(page, png, again);
        difference.Elsewhere.Should().Be(0, $"the same camera of the same drawing makes the same picture, without its window: {difference}");
        difference.Pixels.Should().BeInRange(0, 200, $"only the edges of some lines may be rounded otherwise: {difference}");
    }
}

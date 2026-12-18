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
/// mask's colour chosen there stays in the design.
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

    [Fact]
    public async Task BOARD3D_shows_the_board_drawn_and_exports_it_as_a_PNG_and_a_GLB()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-3d")).Page;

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
        await CommandAsync(page, "PLACE");
        var place = page.Locator("[data-pcb-place]");
        await Pw.Expect(place).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-place-search]").FillAsync(Component);
        await page.Locator($"[data-pcb-place-row='{Component}'] [data-pcb-place-choose]").ClickAsync();
        await Pw.Expect(place).ToBeHiddenAsync(new() { Timeout = Timeout });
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
        await Pw.Expect(page.Locator("[data-pcb-board3d-unsupported]")).ToHaveCountAsync(0);

        // The view as PNG: a drawn picture has many colours (the board, its copper and the shading), an empty one has one.
        var png = await page.RunAndWaitForDownloadAsync(() => page.Locator("[data-pcb-board3d-png]").ClickAsync(), new() { Timeout = Timeout });
        png.SuggestedFilename.Should().EndWith(".png");
        var picture = await File.ReadAllBytesAsync(await png.PathAsync());
        var colours = await page.EvaluateAsync<int>(
            """
            async (base64) => {
              const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
              const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
              const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
              const g = canvas.getContext('2d');
              g.drawImage(bitmap, 0, 0);
              const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
              const seen = new Set();
              for (let i = 0; i < data.length; i += 4 * 7) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
              return seen.size;
            }
            """,
            Convert.ToBase64String(picture));
        colours.Should().BeGreaterThan(8, "the canvas shows the board, not only its background");

        // The board as .glb: a binary glTF, its JSON chunk naming meshes.
        var glb = await page.RunAndWaitForDownloadAsync(() => page.Locator("[data-pcb-board3d-glb]").ClickAsync(), new() { Timeout = Timeout });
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

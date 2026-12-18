using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Xunit.Abstractions;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The board's outputs end to end, on a desktop, a tablet and a phone (<c>docs/mercator_pcb_PRD.md</c> §5.7 F9). The user belongs to no
/// group: the PCB program unit is every signed-in user's since P4 (D25). A part from the wizard goes on the sheet and on the board, the
/// board gets its edge and a track; BOM sets a parameter on the part's line; FAB downloads one zip with JLCPCB's names; BOARDEXPORT
/// downloads the board as a DXF with KiCad's layer names. It writes how long FAB took to the output.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbOutputsTests : MercatorBrowserTest
{
    private const string Component = "E2E fab resistor";
    private readonly ITestOutputHelper output;

    public MercatorPcbOutputsTests(MercatorE2ECollectionFixture fixture, ITestOutputHelper output) : base(fixture) => this.output = output;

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

    [Theory]
    [InlineData("desktop")]
    [InlineData("tablet")]
    [InlineData("phone")]
    public async Task A_signed_in_user_makes_the_fab_files_the_BOM_and_the_board_drawing(string device)
    {
        var page = (await SignInNewUserAsync(Devices[device], $"pcb-fab-{device}")).Page;

        // D25: the components and designs are a plain user's: the wizard makes a chip resistor with an 0603 footprint.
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

        // The board: the footprint from the tray, the edge, and a track from the left pad.
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "PLACEBOARD");
        await AnswerAsync(page, "20.32,20.32");
        await SavedAsync(page);
        await CommandAsync(page, "OUTLINE");
        await AnswerAsync(page, "0,0", "40,30");
        await SavedAsync(page);
        await CommandAsync(page, "ROUTE");
        await AnswerAsync(page, "19.5,20.32", "10,20.32", "", "");
        await SavedAsync(page);

        // F5: BOM lists the part's line; an LCSC number set on it shows in its own column, as one step.
        await CommandAsync(page, "BOM");
        var bom = page.Locator("[data-pcb-bom]");
        await Pw.Expect(bom).ToBeVisibleAsync(new() { Timeout = Timeout });
        var line = page.Locator("[data-pcb-bom-group]");
        await Pw.Expect(line).ToHaveCountAsync(1, new() { Timeout = Timeout });
        // The toggle's host has no box of its own: its label takes the click (the hand check).
        await line.Locator("[data-pcb-bom-choose] label").ClickAsync();
        await page.Locator("[data-pcb-bom-name]").FillAsync("LCSC");
        await page.Locator("[data-pcb-bom-value]").FillAsync("C25804");
        await page.Locator("[data-pcb-bom-set]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-bom-groups] th").Filter(new() { HasText = "LCSC" })).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-bom-group]")).ToContainTextAsync("C25804", new() { Timeout = Timeout });
        await page.Locator("[data-pcb-bom-close]").ClickAsync();
        await Pw.Expect(bom).ToBeHiddenAsync(new() { Timeout = Timeout });
        await SavedAsync(page);

        // F4: FAB, JLCPCB's names, one zip: the copper, mask, silk and outline Gerbers, the job, the BOM and the CPL.
        await CommandAsync(page, "FAB");
        var fab = page.Locator("[data-pcb-fab]");
        await Pw.Expect(fab).ToBeVisibleAsync(new() { Timeout = Timeout });
        var make = page.Locator("[data-pcb-fab-make]");
        await Pw.Expect(make).ToBeEnabledAsync(new() { Timeout = Timeout });
        var clock = Stopwatch.StartNew();
        var download = await page.RunAndWaitForDownloadAsync(() => make.ClickAsync(), new() { Timeout = Timeout });
        output.WriteLine($"FAB on the {device} in {clock.ElapsedMilliseconds} ms");
        download.SuggestedFilename.Should().EndWith("-jlcpcb.zip");
        var names = Entries(await File.ReadAllBytesAsync(await download.PathAsync()));
        foreach (var extension in new[] { ".GTL", ".GBL", ".GTS", ".GBS", ".GTO", ".GKO", ".gbrjob", "-BOM.csv", "-CPL.csv" })
            names.Any(name => name.EndsWith(extension, StringComparison.Ordinal)).Should().BeTrue($"the zip holds the {extension} file");
        // The board has only the 0603's surface pads and a track: no hole, so no drill file (fab.ts writes one per kind of hole there is).
        names.Any(name => name.EndsWith(".drl", StringComparison.Ordinal)).Should().BeFalse("the board has no hole");
        await Pw.Expect(fab).ToBeHiddenAsync(new() { Timeout = Timeout });
        // The fab chosen stays in the design.
        await SavedAsync(page);

        // F6: BOARDEXPORT writes the board as a DXF, its layers named as KiCad names them.
        await CommandAsync(page, "BOARDEXPORT");
        var export = page.Locator("[data-pcb-board-export]");
        await Pw.Expect(export).ToBeVisibleAsync(new() { Timeout = Timeout });
        var apply = page.Locator("[data-pcb-board-export-apply]");
        await Pw.Expect(apply).ToBeEnabledAsync(new() { Timeout = Timeout });
        var drawing = await page.RunAndWaitForDownloadAsync(() => apply.ClickAsync(), new() { Timeout = Timeout });
        drawing.SuggestedFilename.Should().EndWith("-board.dxf");
        var dxf = Encoding.UTF8.GetString(await File.ReadAllBytesAsync(await drawing.PathAsync()));
        foreach (var layer in new[] { "F.Cu", "B.Cu", "Edge.Cuts", "F.SilkS", "F.Mask" })
            dxf.Should().Contain(layer, $"the drawing has the {layer} layer");
    }

    /// <summary>The names of a zip's files.</summary>
    private static List<string> Entries(byte[] zip)
    {
        using var archive = new ZipArchive(new MemoryStream(zip), ZipArchiveMode.Read);
        return archive.Entries.Select(entry => entry.FullName).ToList();
    }
}

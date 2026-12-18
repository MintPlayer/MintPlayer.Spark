using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The design's interchange end to end (<c>docs/mercator_pcb_PRD.md</c> §5.11 I7). A design made here goes out: KICADEXPORT downloads one
/// zip with the KiCad project, its sheets, its board and its parts, and FAB writes IPC-D-356A, the Gerber X3 component layer and
/// IPC-2581 when they are chosen. An EAGLE board of our own comes in through "Import a design…" on the designs list, and opens as a
/// design whose part and net KICADEXPORT writes again.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbInterchangeTests : MercatorBrowserTest
{
    private const string Component = "E2E interchange resistor";

    public MercatorPcbInterchangeTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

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
    public async Task A_design_goes_out_to_KiCad_and_to_the_fab_with_the_netlist_the_component_layers_and_IPC_2581()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-interchange-out")).Page;

        // A part from the wizard on the sheet and on the board, the board's edge and a track.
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
        await CommandAsync(page, "ROUTE");
        await AnswerAsync(page, "19.5,20.32", "10,20.32", "", "");
        await SavedAsync(page);

        // I1: the KiCad project, in one folder named after the design, with the parts it needs.
        var project = await page.RunAndWaitForDownloadAsync(() => CommandAsync(page, "KICADEXPORT"), new() { Timeout = Timeout });
        project.SuggestedFilename.Should().EndWith("-kicad.zip");
        var kicad = await ZipAsync(project);
        foreach (var extension in new[] { ".kicad_pro", ".kicad_sch", ".kicad_pcb", ".kicad_sym", ".kicad_mod" })
            kicad.Keys.Any(name => name.EndsWith(extension, StringComparison.Ordinal)).Should().BeTrue($"the project holds a {extension} file");
        var board = kicad.Single(entry => entry.Key.EndsWith(".kicad_pcb", StringComparison.Ordinal)).Value;
        board.Should().StartWith("(kicad_pcb");
        board.Should().Contain("Edge.Cuts");
        await IdleAsync(page);

        // I5: the three files are off until chosen; chosen, they are in the zip.
        await CommandAsync(page, "FAB");
        var fab = page.Locator("[data-pcb-fab]");
        await Pw.Expect(fab).ToBeVisibleAsync(new() { Timeout = Timeout });
        foreach (var choice in new[] { "[data-pcb-fab-ipc356]", "[data-pcb-fab-x3]", "[data-pcb-fab-ipc2581]" })
        {
            var box = fab.Locator($"{choice} input");
            await Pw.Expect(box).Not.ToBeCheckedAsync(new() { Timeout = Timeout });
            await box.CheckAsync();
            await Pw.Expect(box).ToBeCheckedAsync(new() { Timeout = Timeout });
        }
        var make = page.Locator("[data-pcb-fab-make]");
        await Pw.Expect(make).ToBeEnabledAsync(new() { Timeout = Timeout });
        var files = await page.RunAndWaitForDownloadAsync(() => make.ClickAsync(), new() { Timeout = Timeout });
        var made = await ZipAsync(files);
        var netlist = made.Single(entry => entry.Key.EndsWith("-ipc356.ipc", StringComparison.Ordinal)).Value;
        netlist.Should().Contain("317");
        netlist.TrimEnd().Should().EndWith("999");
        made.Single(entry => entry.Key.EndsWith("-component-top.gbr", StringComparison.Ordinal)).Value.Should().Contain("%TF.FileFunction,Component,L1,Top*%");
        made.Single(entry => entry.Key.EndsWith(".ipc2581.xml", StringComparison.Ordinal)).Value.Should().Contain("<IPC-2581");
        await Pw.Expect(fab).ToBeHiddenAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task An_EAGLE_board_comes_in_as_a_new_design_and_goes_out_again_to_KiCad()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-interchange-in")).Page;

        // I3, I6: "Import a design…" takes an EAGLE board alone; a design with nothing left out opens at once.
        await page.GotoAsync("/query/my-pcb-designs");
        // The action bar draws each action more than once (to measure, and for "More"): the visible button opens the file chooser.
        var chooser = await page.RunAndWaitForFileChooserAsync(() => ClickInActionBarAsync(page, "[data-pcb-design-import]"), new() { Timeout = Timeout });
        var opened = page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await chooser.SetFilesAsync(new FilePayload
        {
            Name = "Divider.brd",
            MimeType = "application/xml",
            Buffer = Encoding.UTF8.GetBytes(EagleBoard),
        });
        // What the import left out is listed first, when there is any; the design opens from there.
        var report = page.Locator("[data-pcb-design-import-report]").Filter(new() { Visible = true });
        var first = await Task.WhenAny(opened, report.WaitForAsync(new() { Timeout = Timeout }));
        if (first != opened)
        {
            await Pw.Expect(page.Locator("[data-pcb-design-import-failed]").Filter(new() { Visible = true })).ToHaveCountAsync(0);
            await page.Locator("[data-pcb-design-import-open]").Filter(new() { Visible = true }).ClickAsync();
        }
        await opened;
        await WaitForViewerAsync(page);

        // The part and its net came in: the design's own KiCad export writes them again.
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        var project = await page.RunAndWaitForDownloadAsync(() => CommandAsync(page, "KICADEXPORT"), new() { Timeout = Timeout });
        var kicad = await ZipAsync(project);
        var board = kicad.Single(entry => entry.Key.EndsWith(".kicad_pcb", StringComparison.Ordinal)).Value;
        board.Should().Contain("\"R1\"");
        board.Should().Contain("\"IN\"");
    }

    /// <summary>A zip's files by name, as text.</summary>
    private static async Task<Dictionary<string, string>> ZipAsync(IDownload download)
    {
        var bytes = await File.ReadAllBytesAsync(await download.PathAsync());
        using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        var files = new Dictionary<string, string>();
        foreach (var entry in archive.Entries)
        {
            using var reader = new StreamReader(entry.Open(), Encoding.UTF8);
            files[entry.FullName] = await reader.ReadToEndAsync();
        }
        return files;
    }

    /// <summary>
    /// An EAGLE 9 board of our own: a 40 × 30 mm edge (layer 20), one 0603 resistor of a library in the file, and its net IN with a track
    /// from pad 1. Written for this test from the files' structure (§2.4: the DTD's licence was not found, so no file of EAGLE's is used).
    /// </summary>
    private const string EagleBoard = """
        <?xml version="1.0" encoding="utf-8"?>
        <!DOCTYPE eagle SYSTEM "eagle.dtd">
        <eagle version="9.6.2">
        <drawing>
        <settings>
        <setting alwaysvectorfont="no"/>
        </settings>
        <grid distance="0.1" unitdist="mm" unit="mm" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="mm" altunit="mm"/>
        <layers>
        <layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
        <layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
        <layer number="20" name="Dimension" color="24" fill="1" visible="yes" active="yes"/>
        <layer number="21" name="tPlace" color="7" fill="1" visible="yes" active="yes"/>
        <layer number="25" name="tNames" color="7" fill="1" visible="yes" active="yes"/>
        <layer number="27" name="tValues" color="7" fill="1" visible="yes" active="yes"/>
        </layers>
        <board>
        <plain>
        <wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/>
        <wire x1="40" y1="0" x2="40" y2="30" width="0" layer="20"/>
        <wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20"/>
        <wire x1="0" y1="30" x2="0" y2="0" width="0" layer="20"/>
        </plain>
        <libraries>
        <library name="e2e">
        <packages>
        <package name="R0603">
        <smd name="1" x="-0.75" y="0" dx="0.9" dy="0.95" layer="1"/>
        <smd name="2" x="0.75" y="0" dx="0.9" dy="0.95" layer="1"/>
        <wire x1="-1.4" y1="0.7" x2="1.4" y2="0.7" width="0.12" layer="21"/>
        <wire x1="-1.4" y1="-0.7" x2="1.4" y2="-0.7" width="0.12" layer="21"/>
        <text x="0" y="1.2" size="1" layer="25" align="bottom-center">&gt;NAME</text>
        <text x="0" y="-1.2" size="1" layer="27" align="top-center">&gt;VALUE</text>
        </package>
        </packages>
        </library>
        </libraries>
        <designrules name="default">
        <param name="mdWireWire" value="0.2mm"/>
        <param name="msWidth" value="0.2mm"/>
        </designrules>
        <elements>
        <element name="R1" library="e2e" package="R0603" value="10k" x="20" y="15"/>
        </elements>
        <signals>
        <signal name="IN">
        <contactref element="R1" pad="1"/>
        <wire x1="19.25" y1="15" x2="10" y2="15" width="0.25" layer="1"/>
        </signal>
        </signals>
        </board>
        </drawing>
        </eagle>
        """;
}

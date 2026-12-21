using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A design from its schematic to its board, its 3D view and its enclosure, by what the screen offers
/// (<c>docs/mercator_command_ui_PRD.md</c> SC1 to SC3, SC10, SC12 to SC15): the tools and the windows of each tab, the board's list of
/// what is left, an outline drawn as lines on the Outline layer, "Place all" and "Autoroute" that show their result before it is kept,
/// and the tabs that lead to the 3D view and the case. Last, a tool found by a Dutch word.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbWorkflowTests : MercatorBrowserTest
{
    public MercatorPcbWorkflowTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static ILocator LayoutTab(IPage page, string name)
        => page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });

    /// <summary>A line of the board's list of what is left (D45), and a button on it.</summary>
    private static ILocator Todo(IPage page, string line) => page.Locator($"[data-pcb-todo='{line}']");

    private static ILocator TodoButton(IPage page, string action) => page.Locator($"[data-pcb-todo-run='{action}']");

    /// <summary>The result a command shows before it changes anything (D45), kept.</summary>
    private static async Task KeepAsync(IPage page, string found)
    {
        await Pw.Expect(page.Locator("[data-viewer-review-text]")).ToContainTextAsync(found, new() { Timeout = Timeout });
        await page.Locator("[data-viewer-review-answer='keep']").ClickAsync();
        await IdleAsync(page);
        await SavedAsync(page);
    }

    [Fact]
    public async Task A_schematic_becomes_a_board_its_3D_view_and_its_enclosure_by_what_the_screen_offers()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-workflow")).Page;
        await ImportDesignAsync(page, "Chain.sch", Schematic);
        var design = new Uri(page.Url).AbsolutePath;

        // SC1: it opens on its schematic, with the schematic's tools and the parts beside it.
        var layout = LayoutTab(page, "PCB layout");
        await Pw.Expect(layout).Not.ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-tool-window='parts']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Tool(page, "pcbWire")).ToBeVisibleAsync();
        await Pw.Expect(Tool(page, "pcbRoute")).ToHaveCountAsync(0);

        // SC2: on the board the tools are the board's, and the screen says what it still needs.
        await layout.ClickAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(Tool(page, "pcbRoute")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Tool(page, "pcbOutline")).ToBeVisibleAsync();
        await Pw.Expect(Tool(page, "pcbWire")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-tool-window='parts']")).ToBeHiddenAsync();
        await Pw.Expect(page.Locator("[data-pcb-outline-hint]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Todo(page, "parts")).ToContainTextAsync("Parts to place: 3", new() { Timeout = Timeout });
        await Pw.Expect(Todo(page, "outline")).ToContainTextAsync("No outline yet");

        // SC12: what closes on the Outline layer is the board's edge, whatever it was drawn with: two runs of lines and an arc.
        var edge = page.Locator("[data-layer='Edge.Cuts'] [data-layer-choose]");
        await edge.ClickAsync();
        await Pw.Expect(edge).ToHaveAttributeAsync("aria-pressed", "true", new() { Timeout = Timeout });
        await RunAsync(page, "L", "0,40", "0,0", "60,0", "60,40", "");
        await IdleAsync(page);
        await Pw.Expect(Todo(page, "outline")).ToContainTextAsync("not closed", new() { Timeout = Timeout });
        await RunAsync(page, "ARC", "60,40", "C", "30,40", "0,40");
        await IdleAsync(page);
        await Pw.Expect(Todo(page, "outline")).ToContainTextAsync("The outline is closed", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-outline-hint]")).ToHaveCountAsync(0);
        await SavedAsync(page);

        // SC10: the waiting parts are arranged, and stand there once that is kept.
        await TodoButton(page, "pcbPlaceAll").ClickAsync();
        await KeepAsync(page, "Parts arranged: 3");
        await Pw.Expect(Todo(page, "parts")).ToContainTextAsync("Every part is on the board", new() { Timeout = Timeout });
        await Pw.Expect(Todo(page, "connections")).ToContainTextAsync("Connections to make: 3", new() { Timeout = Timeout });

        // SC13: so is the copper. One Undo takes it back, and it is made again.
        await TodoButton(page, "pcbAutoroute").ClickAsync();
        await KeepAsync(page, "Connections routed: 3 of 3");
        await Pw.Expect(Todo(page, "connections")).ToContainTextAsync("Every connection is made", new() { Timeout = Timeout });
        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(Todo(page, "connections")).ToContainTextAsync("Connections to make: 3", new() { Timeout = Timeout });
        await page.Locator("[data-viewer-redo]").ClickAsync();
        await Pw.Expect(Todo(page, "connections")).ToContainTextAsync("Every connection is made", new() { Timeout = Timeout });
        await SavedAsync(page);
        // Multi-board PRD D50: the checks follow every change by themselves, and the line has no button while nothing is found.
        await Pw.Expect(Todo(page, "check")).ToContainTextAsync(new Regex("^\\s*Checked"), new() { Timeout = Timeout });

        // SC14: the 3D view is one click away, from the schematic too.
        await page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasNotText = "PCB layout" }).First.ClickAsync();
        await WaitForViewerAsync(page);
        await page.Locator("[data-viewer-3d]").ClickAsync();
        await Pw.Expect(page.Locator("[data-tool-window='board3d'] [data-pcb-board3d]")).ToHaveAttributeAsync("data-pcb-board3d-drawn", "", new() { Timeout = Timeout });

        // SC15: the case is a drawing of its own with the board standing in it, and the two lead to each other by their tabs.
        await page.Locator("[data-viewer-enclosure-new]").ClickAsync();
        await page.Locator("[data-enclosure-make]").ClickAsync();
        await page.WaitForURLAsync(url => url.Contains("/d/", StringComparison.Ordinal) && new Uri(url).AbsolutePath != design, new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await CommandAsync(page, "LINKS");
        await Pw.Expect(page.Locator("[data-links] [data-link-kind='reference']")).ToHaveAttributeAsync("data-link-state", "upToDate", new() { Timeout = Timeout });

        // Multi-board PRD D20, D23, D25: the case in 3D with the board in it, changed by a number, and its file for a 3D printer.
        await page.Locator("[data-viewer-case3d]").ClickAsync();
        var enclosure3d = page.Locator("[data-tool-window='case3d']");
        await Pw.Expect(enclosure3d.Locator("[data-stage3d-drawn]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(enclosure3d.Locator("[data-case-board]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(enclosure3d.Locator("[data-case-not-whole]")).ToHaveCountAsync(0);

        // Multi-board PRD D50: the Assembly window, the enclosure as the root with its board under it and the case beside it; the board's design is
        // checked by the assembly's worker, since it isn't open here.
        await page.Locator("[data-tool-windows]").ClickAsync();
        await page.Locator("[data-tool-window-toggle='assembly']").ClickAsync();
        var assembly = page.Locator("[data-tool-window='assembly']");
        await Pw.Expect(assembly.Locator("[data-assembly-line='assembly']")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(assembly.Locator("[data-assembly-line='board']")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(assembly.Locator("[data-assembly-line='case']")).ToHaveCountAsync(1);
        await Pw.Expect(assembly.Locator("[data-assembly-line='physical']")).ToHaveCountAsync(0);
        await Pw.Expect(assembly.Locator("[data-assembly-busy]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        // Closed again: it floats over the case's window, whose fields and buttons come next.
        await page.Locator("[data-tool-windows]").ClickAsync();
        await page.Locator("[data-tool-window-toggle='assembly']").ClickAsync();
        await Pw.Expect(assembly).ToBeHiddenAsync(new() { Timeout = Timeout });

        var size = enclosure3d.Locator("[data-case-size]");
        var before = await size.InnerTextAsync();
        var wall = enclosure3d.Locator("[data-case-field='wall']");
        await wall.FillAsync("4");
        await wall.BlurAsync();
        await Pw.Expect(size).Not.ToHaveTextAsync(before, new() { Timeout = Timeout });
        await SavedAsync(page);
        var stl = await page.RunAndWaitForDownloadAsync(() => enclosure3d.Locator("[data-case-stl='case']").ClickAsync(), new() { Timeout = Timeout });
        stl.SuggestedFilename.Should().EndWith(".stl");
        var triangles = await File.ReadAllBytesAsync(await stl.PathAsync());
        // A binary STL: a head of 80 bytes, the number of triangles, and 50 bytes for each.
        triangles.Length.Should().Be(84 + (50 * BitConverter.ToInt32(triangles, 80)));
        triangles.Length.Should().BeGreaterThan(84);

        // Opened anew, the board's copy is in the stored drawing and nobody has touched it: the window turns it over and back all the same.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await page.Locator("[data-viewer-case3d]").ClickAsync();
        var turn = enclosure3d.Locator("[data-case-board-turn]");
        await Pw.Expect(turn).ToHaveAttributeAsync("aria-pressed", "false", new() { Timeout = Timeout });
        foreach (var pressed in new[] { "true", "false" })
        {
            await turn.ClickAsync();
            await Pw.Expect(turn).ToHaveAttributeAsync("aria-pressed", pressed, new() { Timeout = Timeout });
        }
        await SavedAsync(page);

        await page.Locator("[data-viewer-design-view='board']").ClickAsync();
        await page.WaitForURLAsync(url => new Uri(url).AbsolutePath == design, new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(layout).ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-enclosure]")).ToHaveCountAsync(1, new() { Timeout = Timeout });

        // Multi-board PRD D23: in the board's own 3D window one switch puts the case round the board, beside the switches of its layers.
        var board3d = page.Locator("[data-tool-window='board3d']");
        await page.Locator("[data-viewer-3d]").ClickAsync();
        await Pw.Expect(board3d.Locator("[data-pcb-board3d]")).ToHaveAttributeAsync("data-pcb-board3d-drawn", "", new() { Timeout = Timeout });
        var enclosure = board3d.Locator("[data-pcb-board3d-enclosure] input");
        await Pw.Expect(enclosure).Not.ToBeCheckedAsync(new() { Timeout = Timeout });
        await enclosure.CheckAsync();
        await Pw.Expect(board3d.Locator("[data-pcb-board3d]")).ToHaveAttributeAsync("data-pcb-board3d-enclosed", "case", new() { Timeout = Timeout });
        await Pw.Expect(board3d.Locator("[data-pcb-board3d-enclosure-state]")).ToHaveCountAsync(0);
        await Pw.Expect(board3d.Locator("[data-pcb-board3d-layer='copper']")).ToHaveCountAsync(1);
        await enclosure.UncheckAsync();
        await Pw.Expect(board3d.Locator("[data-pcb-board3d-enclosed]")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // SC3: a Dutch word for it finds the outline, with where its button stands, and Enter runs it.
        await page.GotoAsync($"{design}?lang=nl");
        await WaitForViewerAsync(page);
        await page.Keyboard.PressAsync("Control+Shift+K");
        var search = page.Locator("[data-palette-search]");
        await Pw.Expect(search).ToBeFocusedAsync(new() { Timeout = Timeout });
        await search.FillAsync("rand");
        var first = page.Locator("[data-palette-command]").First;
        await Pw.Expect(first).ToHaveAttributeAsync("data-palette-command", "pcbOutline", new() { Timeout = Timeout });
        await Pw.Expect(first).ToContainTextAsync("Printplaatomtrek");
        await Pw.Expect(first.Locator("[data-palette-place]")).ToContainTextAsync("Gereedschap › Printplaat");
        await search.PressAsync("Enter");
        await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });
    }

    /// <summary>
    /// An EAGLE 9 schematic of our own: three 0603 resistors, each joined to the next and the last to the first, so the board has three
    /// connections to make. Written for this test from the files' structure, as <c>MercatorPcbInterchangeTests</c>' board is.
    /// </summary>
    internal const string Schematic = """
        <?xml version="1.0" encoding="utf-8"?>
        <!DOCTYPE eagle SYSTEM "eagle.dtd">
        <eagle version="9.6.2">
        <drawing>
        <settings>
        <setting alwaysvectorfont="no"/>
        </settings>
        <grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
        <layers>
        <layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
        <layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
        <layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
        <layer number="91" name="Nets" color="2" fill="1" visible="yes" active="yes"/>
        <layer number="94" name="Symbols" color="4" fill="1" visible="yes" active="yes"/>
        </layers>
        <schematic xreflabel="%F%N/%S.%C%R" xrefpart="/%S.%C%R">
        <libraries>
        <library name="e2e">
        <packages>
        <package name="R0603">
        <smd name="1" x="-0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
        <smd name="2" x="0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
        <text x="0" y="1.2" size="0.8" layer="25" align="bottom-center">&gt;NAME</text>
        <text x="0" y="-1.2" size="0.8" layer="27" align="top-center">&gt;VALUE</text>
        </package>
        </packages>
        <symbols>
        <symbol name="R">
        <wire x1="-2.54" y1="0.762" x2="2.54" y2="0.762" width="0.254" layer="94"/>
        <wire x1="2.54" y1="0.762" x2="2.54" y2="-0.762" width="0.254" layer="94"/>
        <wire x1="2.54" y1="-0.762" x2="-2.54" y2="-0.762" width="0.254" layer="94"/>
        <wire x1="-2.54" y1="-0.762" x2="-2.54" y2="0.762" width="0.254" layer="94"/>
        <text x="0" y="1.5" size="1.778" layer="95" align="bottom-center">&gt;NAME</text>
        <text x="0" y="-3.5" size="1.778" layer="96">&gt;VALUE</text>
        <pin name="1" x="-5.08" y="0" visible="off" length="short" direction="pas"/>
        <pin name="2" x="5.08" y="0" visible="off" length="short" direction="pas" rot="R180"/>
        </symbol>
        </symbols>
        <devicesets>
        <deviceset name="R" prefix="R" uservalue="yes">
        <gates>
        <gate name="G$1" symbol="R" x="0" y="0"/>
        </gates>
        <devices>
        <device name="0603" package="R0603">
        <connects>
        <connect gate="G$1" pin="1" pad="1"/>
        <connect gate="G$1" pin="2" pad="2"/>
        </connects>
        <technologies>
        <technology name=""/>
        </technologies>
        </device>
        </devices>
        </deviceset>
        </devicesets>
        </library>
        </libraries>
        <attributes>
        </attributes>
        <variantdefs>
        </variantdefs>
        <classes>
        <class number="0" name="default" width="0" drill="0">
        </class>
        </classes>
        <parts>
        <part name="R1" library="e2e" deviceset="R" device="0603" value="1k"/>
        <part name="R2" library="e2e" deviceset="R" device="0603" value="2k"/>
        <part name="R3" library="e2e" deviceset="R" device="0603" value="3k"/>
        </parts>
        <sheets>
        <sheet>
        <plain>
        </plain>
        <instances>
        <instance part="R1" gate="G$1" x="25.4" y="25.4"/>
        <instance part="R2" gate="G$1" x="50.8" y="25.4"/>
        <instance part="R3" gate="G$1" x="76.2" y="25.4"/>
        </instances>
        <busses>
        </busses>
        <nets>
        <net name="A" class="0">
        <segment>
        <pinref part="R1" gate="G$1" pin="2"/>
        <pinref part="R2" gate="G$1" pin="1"/>
        <wire x1="30.48" y1="25.4" x2="45.72" y2="25.4" width="0.1524" layer="91"/>
        </segment>
        </net>
        <net name="B" class="0">
        <segment>
        <pinref part="R2" gate="G$1" pin="2"/>
        <pinref part="R3" gate="G$1" pin="1"/>
        <wire x1="55.88" y1="25.4" x2="71.12" y2="25.4" width="0.1524" layer="91"/>
        </segment>
        </net>
        <net name="C" class="0">
        <segment>
        <pinref part="R3" gate="G$1" pin="2"/>
        <pinref part="R1" gate="G$1" pin="1"/>
        <wire x1="81.28" y1="25.4" x2="81.28" y2="12.7" width="0.1524" layer="91"/>
        <wire x1="81.28" y1="12.7" x2="20.32" y2="12.7" width="0.1524" layer="91"/>
        <wire x1="20.32" y1="12.7" x2="20.32" y2="25.4" width="0.1524" layer="91"/>
        </segment>
        </net>
        </nets>
        </sheet>
        </sheets>
        </schematic>
        </drawing>
        </eagle>
        """;
}

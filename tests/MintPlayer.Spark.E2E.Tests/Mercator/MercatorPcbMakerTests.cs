using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Who makes the board, and what that makes of it (<c>docs/mercator_pcb_quality_PRD.md</c> §8.2, <c>docs/mercator_pcb_capabilities_PRD.md</c>): the
/// first design asks who makes its user's boards, and the answer is for all of them; a maker without a tool for the board's via is an error of the
/// check, and the first maker chosen again takes it away; and a header whose holes are not plated is soldered on the side opposite it, where ROUTE
/// takes its track, with a via when that comes from the other side, and where "Other side" brings the track after the header was turned over.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbMakerTests : MercatorBrowserTest
{
    private const string Fab = "JLCPCB";
    private const string Rivets = "Hand-made, rivets";

    public MercatorPcbMakerTests(MercatorE2ECollectionFixture fixture) : base(fixture)
    {
    }

    private static Task IdleAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static ILocator Marker(IPage page, string code) => page.Locator($"[data-pcb-marker='{code}']");

    /// <summary>Runs a command with its answers, until it is idle again and what it changed is stored.</summary>
    private static async Task DoneAsync(IPage page, string command, params string[] lines)
    {
        await RunAsync(page, command, lines);
        await IdleAsync(page);
        await SavedAsync(page);
    }

    /// <summary>The design's board, opened from the import, after the question who makes the user's boards was answered.</summary>
    private async Task<IPage> OpenBoardAsync(string user, string schematic, string maker)
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], user, asksPcbMaker: true)).Page;
        await ImportDesignAsync(page, "Maker.sch", schematic);
        await page.Locator("[data-pcb-maker-question-choice] select").SelectOptionAsync(new SelectOptionValue { Label = maker });
        await page.Locator("[data-pcb-maker-question-ok]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-maker-question]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await SavedAsync(page);
        await page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex("^\\s*PCB layout\\s*$") }).ClickAsync();
        await WaitForViewerAsync(page);
        return page;
    }

    private static async Task ChooseMakerAsync(IPage page, string maker, string plates)
    {
        await page.Locator("[data-pcb-maker-choice] select").SelectOptionAsync(new SelectOptionValue { Label = maker });
        await Pw.Expect(page.Locator("[data-pcb-maker-plates]")).ToContainTextAsync(plates, new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    [Fact]
    public async Task The_first_design_asks_who_makes_the_boards_and_another_maker_gives_errors_that_go_with_the_first()
    {
        var page = await OpenBoardAsync("pcb-maker", MercatorPcbWorkflowTests.Schematic, Fab);

        // The fab drills any size, so its via is right.
        await Pw.Expect(page.Locator("[data-pcb-maker-plates]")).ToContainTextAsync("Plates the holes", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-maker-source='account']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await DoneAsync(page, "VIA", "10,10", "");
        await CommandAsync(page, "DRC");
        // A via that joins nothing is a warning under every maker: it says that the check is done.
        await Pw.Expect(Marker(page, "danglingVia")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(Marker(page, "viaSize")).ToHaveCountAsync(0);

        // There is no rivet for a hole of 0.3 mm. The check runs by itself.
        await ChooseMakerAsync(page, Rivets, "Does not plate");
        await Pw.Expect(Marker(page, "viaSize")).ToHaveCountAsync(1, new() { Timeout = Timeout });

        await ChooseMakerAsync(page, Fab, "Plates the holes");
        await Pw.Expect(Marker(page, "viaSize")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // The answer is the account's, whatever was chosen for that design: the next one has it without asking.
        await ImportDesignAsync(page, "Second.sch", MercatorPcbWorkflowTests.Schematic);
        await page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex("^\\s*PCB layout\\s*$") }).ClickAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-pcb-maker-plates]")).ToContainTextAsync("Plates the holes", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-maker-question]")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task A_header_without_plated_holes_is_routed_on_its_soldering_side_and_turned_over_it_is_repaired()
    {
        var page = await OpenBoardAsync("pcb-plating", Headers, Rivets);
        await Pw.Expect(page.Locator("[data-pcb-maker-plates]")).ToContainTextAsync("Does not plate", new() { Timeout = Timeout });
        await DoneAsync(page, "PLACEBOARD", "10,10", "10,30");

        // On the top, where the headers stand, a track comes to a pad of theirs with a via before it, and its last bit on the bottom.
        var top = page.Locator("[data-layer='F.Cu'] [data-layer-choose]");
        await top.ClickAsync();
        await Pw.Expect(top).ToHaveAttributeAsync("aria-pressed", "true", new() { Timeout = Timeout });
        await DoneAsync(page, "ROUTE", "20,20", "10,10", "");
        await CommandAsync(page, "DRC");
        await Pw.Expect(page.Locator("[data-pcb-todo='check']")).ToContainTextAsync(new Regex("^\\s*Checked"), new() { Timeout = Timeout });
        await Pw.Expect(Marker(page, "padBodySide")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).Not.ToContainTextAsync("soldered on the other side");
        await CommandAsync(page, "UNDO");
        await SavedAsync(page);

        // From the pad it starts on the bottom by itself, and the pad it ends at finishes it.
        await DoneAsync(page, "ROUTE", "10,10", "10,30", "");
        await CommandAsync(page, "DRC");
        await Pw.Expect(page.Locator("[data-pcb-todo='check']")).ToContainTextAsync(new Regex("^\\s*Checked"), new() { Timeout = Timeout });
        await Pw.Expect(Marker(page, "padBodySide")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-pcb-todo='connections']")).ToContainTextAsync("Every connection is made", new() { Timeout = Timeout });

        // Both headers to the bottom: their leads come out at the top now, and the track is where they stand.
        await DoneAsync(page, "FLIP", "ALL", "");
        await CommandAsync(page, "DRC");
        await Pw.Expect(Marker(page, "padBodySide").First).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-marker-repair='otherSide']").First.ClickAsync();
        await Pw.Expect(Marker(page, "padBodySide")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-todo='connections']")).ToContainTextAsync("Every connection is made", new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    /// <summary>
    /// An EAGLE 9 schematic of our own: two headers of three pins, whose middle pins are joined. Written for this test from the files'
    /// structure, as <see cref="MercatorPcbWorkflowTests.Schematic"/> is.
    /// </summary>
    private const string Headers = """
        <?xml version="1.0" encoding="utf-8"?>
        <!DOCTYPE eagle SYSTEM "eagle.dtd">
        <eagle version="9.6.2">
        <drawing>
        <grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
        <layers>
        <layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
        <layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
        <layer number="91" name="Nets" color="2" fill="1" visible="yes" active="yes"/>
        <layer number="94" name="Symbols" color="4" fill="1" visible="yes" active="yes"/>
        </layers>
        <schematic>
        <libraries>
        <library name="e2e">
        <packages>
        <package name="HDR3">
        <pad name="1" x="-2.54" y="0" drill="1" diameter="1.8"/>
        <pad name="2" x="0" y="0" drill="1" diameter="1.8"/>
        <pad name="3" x="2.54" y="0" drill="1" diameter="1.8"/>
        <text x="0" y="1.8" size="1" layer="25" align="bottom-center">&gt;NAME</text>
        </package>
        </packages>
        <symbols>
        <symbol name="H">
        <wire x1="-2.54" y1="7.62" x2="-2.54" y2="-7.62" width="0.254" layer="94"/>
        <pin name="1" x="-5.08" y="5.08" length="short" direction="pas"/>
        <pin name="2" x="-5.08" y="0" length="short" direction="pas"/>
        <pin name="3" x="-5.08" y="-5.08" length="short" direction="pas"/>
        </symbol>
        </symbols>
        <devicesets>
        <deviceset name="HDR3" prefix="J">
        <gates>
        <gate name="G$1" symbol="H" x="0" y="0"/>
        </gates>
        <devices>
        <device name="" package="HDR3">
        <connects>
        <connect gate="G$1" pin="1" pad="1"/>
        <connect gate="G$1" pin="2" pad="2"/>
        <connect gate="G$1" pin="3" pad="3"/>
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
        <parts>
        <part name="J1" library="e2e" deviceset="HDR3" device=""/>
        <part name="J2" library="e2e" deviceset="HDR3" device=""/>
        </parts>
        <sheets>
        <sheet>
        <plain>
        </plain>
        <instances>
        <instance part="J1" gate="G$1" x="50.8" y="50.8"/>
        <instance part="J2" gate="G$1" x="50.8" y="76.2"/>
        </instances>
        <busses>
        </busses>
        <nets>
        <net name="MID" class="0">
        <segment>
        <pinref part="J1" gate="G$1" pin="2"/>
        <pinref part="J2" gate="G$1" pin="2"/>
        <wire x1="45.72" y1="50.8" x2="40.64" y2="50.8" width="0.1524" layer="91"/>
        <wire x1="40.64" y1="50.8" x2="40.64" y2="76.2" width="0.1524" layer="91"/>
        <wire x1="40.64" y1="76.2" x2="45.72" y2="76.2" width="0.1524" layer="91"/>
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

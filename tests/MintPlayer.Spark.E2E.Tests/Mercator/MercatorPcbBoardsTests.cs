using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// One schematic on two boards (<c>docs/mercator_multi_board_PRD.md</c> M1 to M3): a board beside the first, a part sent to it from the list of waiting
/// parts, the connection Mercator makes for the nets that cross, and all of it there again after a reload; two tabs at work on it at once; and its boards on
/// one panel, with the drawing of the cable between them (M7).
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbBoardsTests : MercatorBrowserTest
{
    public MercatorPcbBoardsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    private static ILocator LayoutTab(IPage page, string name)
        => page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });

    private static ILocator Todo(IPage page, string line) => page.Locator($"[data-pcb-todo='{line}']");

    /// <summary>The board's waiting parts, arranged and kept.</summary>
    private static async Task PlaceAllAsync(IPage page, int parts)
    {
        await Pw.Expect(Todo(page, "parts")).ToContainTextAsync($"Parts to place: {parts}", new() { Timeout = Timeout });
        // For a single part the list offers Place, which asks for a point.
        if (parts > 1)
            await page.Locator("[data-pcb-todo-run='pcbPlaceAll']").ClickAsync();
        else
            await CommandAsync(page, "PLACEALL");
        await Pw.Expect(page.Locator("[data-viewer-review-text]")).ToContainTextAsync($"Parts arranged: {parts}", new() { Timeout = Timeout });
        await page.Locator("[data-viewer-review-answer='keep']").ClickAsync();
        await Pw.Expect(Todo(page, "parts")).ToContainTextAsync("Every part is on the board", new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    [Fact]
    public async Task A_part_sent_to_a_second_board_is_joined_to_the_first_by_a_connection()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-boards")).Page;
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);

        // D33: a single board is listed too, so its form (and how many are made) can be reached; it can't be deleted.
        await Pw.Expect(page.Locator("[data-pcb-board-row] [data-pcb-board-edit]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-board-delete]")).ToHaveCountAsync(0);

        // D2: a second board is a tab of its own, and the first one is now "Board 1".
        await page.Locator("[data-pcb-new-board]").ClickAsync();
        await page.Locator("[data-pcb-board-form-name]").FillAsync("Display");
        await page.Locator("[data-pcb-board-form-apply]").ClickAsync();
        await Pw.Expect(LayoutTab(page, "Display")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);
        await LayoutTab(page, "Board 1").ClickAsync();
        await WaitForViewerAsync(page);

        // D8, D44: R3 is joined to both others, so the whole of it would go along; only R3 goes, and two nets are cut for it.
        await page.Locator("[data-pcb-tray-row='R3'] [data-pcb-tray-send]").ClickAsync();
        var only = page.Locator("[data-pcb-send-way]").Filter(new() { Has = page.Locator("[data-pcb-send-parts]", new() { HasTextRegex = new Regex("^\\s*R3\\s*$") }) });
        await Pw.Expect(only.Locator("[data-pcb-send-nets]")).ToContainTextAsync("B, C", new() { Timeout = Timeout });
        await only.Locator("input").CheckAsync(new() { Force = true });
        await page.Locator("[data-pcb-send-apply]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-tray-row='R3']")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await SavedAsync(page);
        await PlaceAllAsync(page, 2);

        // D9, D17: the connection Mercator made for them, with a pin for each net.
        await CommandAsync(page, "CONNECTIONS");
        var connection = page.Locator("[data-pcb-connection='J1 – J2']");
        await Pw.Expect(connection).ToBeVisibleAsync(new() { Timeout = Timeout });
        foreach (var net in new[] { "B", "C" })
            await Pw.Expect(page.Locator($"[data-pcb-pin-net='{net}']")).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-pcb-plug-state='placed']")).ToHaveCountAsync(2);
        await Pw.Expect(page.Locator("[data-pcb-connections-waiting]")).ToHaveCountAsync(0);

        await LayoutTab(page, "Display").ClickAsync();
        await WaitForViewerAsync(page);
        await PlaceAllAsync(page, 1);

        // D16: nothing is left between the boards.
        await CommandAsync(page, "ERC");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("Electrical check:", new() { Timeout = Timeout });
        foreach (var code in new[] { "boardSymbolOpen", "netAcrossBoards", "connectorMissing", "connectionFull" })
            await Pw.Expect(page.Locator($"[data-pcb-marker='{code}']")).ToHaveCountAsync(0, new() { Timeout = Timeout });

        // It is the drawing's own: another page reads the same.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(LayoutTab(page, "Board 1")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await LayoutTab(page, "Display").ClickAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "CONNECTIONS");
        await Pw.Expect(connection).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-plug-state='placed']")).ToHaveCountAsync(2);
    }

    [Fact]
    public async Task A_proposed_split_becomes_a_second_implementation_and_the_page_stays_with_it()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-split")).Page;
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);

        // D18: a proposal for two boards, with every part on one of them. Nothing is made yet.
        await page.Locator("[data-pcb-split-command]").ClickAsync();
        var board = page.Locator("[data-pcb-split-board]");
        await Pw.Expect(board).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-split-part]")).ToHaveCountAsync(3, new() { Timeout = Timeout });

        // R3 goes on the second board, and nothing with it: the proposal follows.
        await page.Locator("[data-pcb-split-part='R3']").ClickAsync();
        await page.Locator("[data-pcb-split-put] select").SelectOptionAsync(new SelectOptionValue { Label = "Board 2" });
        await board.Nth(1).Locator("[data-pcb-split-closed] input").CheckAsync(new() { Force = true });
        await Pw.Expect(board.Nth(0).Locator("[data-pcb-split-part]")).ToHaveTextAsync(["R1", "R2"], new() { Timeout = Timeout });
        await Pw.Expect(board.Nth(1).Locator("[data-pcb-split-part]")).ToHaveTextAsync(["R3"]);
        foreach (var net in new[] { "B", "C" })
            await Pw.Expect(page.Locator($"[data-pcb-split-net='{net}']")).ToHaveCountAsync(1);

        // Accepted, its boards are there with their parts on them, and the connection for the two nets.
        await page.Locator("[data-pcb-split-apply]").ClickAsync();
        await Pw.Expect(LayoutTab(page, "Board 2")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);
        await LayoutTab(page, "Board 1").ClickAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(Todo(page, "parts")).ToContainTextAsync("Every part is on the board", new() { Timeout = Timeout });
        await Pw.Expect(Todo(page, "outline")).ToContainTextAsync("The outline is closed");
        await CommandAsync(page, "CONNECTIONS");
        await Pw.Expect(page.Locator("[data-pcb-connection='J1 – J2']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-plug-state='placed']")).ToHaveCountAsync(2);

        // On the sheet the page is still about the proposal, also after a reload (D42).
        await LayoutTab(page, "Sheet 1").ClickAsync();
        await SavedAsync(page);
        await page.ReloadAsync();
        await Pw.Expect(LayoutTab(page, "Board 2")).ToHaveCountAsync(1, new() { Timeout = Timeout });
    }

    [Fact]
    public async Task One_undo_takes_a_proposed_split_back()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-split-undo")).Page;
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        await page.Locator("[data-pcb-split-command]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-split-part]")).ToHaveCountAsync(3, new() { Timeout = Timeout });
        await page.Locator("[data-pcb-split-apply]").ClickAsync();
        await Pw.Expect(LayoutTab(page, "Board 2")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);

        await page.Locator("[data-viewer-undo]").ClickAsync();
        await Pw.Expect(LayoutTab(page, "Board 2")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await Pw.Expect(LayoutTab(page, "PCB layout")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    [Fact]
    public async Task The_boards_of_a_design_are_ordered_on_one_panel_and_their_cable_has_a_drawing()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-panel")).Page;
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        await page.Locator("[data-pcb-split-command]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-split-part]")).ToHaveCountAsync(3, new() { Timeout = Timeout });
        await page.Locator("[data-pcb-split-apply]").ClickAsync();
        await Pw.Expect(LayoutTab(page, "Board 2")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);

        // D15: a cable with plugs between them, and what to order for it.
        await CommandAsync(page, "CONNECTIONS");
        await page.Locator("[data-pcb-connection='J1 – J2']").ClickAsync();
        await page.Locator("[data-pcb-connection-kind] select").SelectOptionAsync(new SelectOptionValue { Label = "Cable with plugs" });
        await Pw.Expect(page.Locator("[data-pcb-connection-order]")).ToContainTextAsync("-XH-A", new() { Timeout = Timeout });
        await page.Locator("[data-pcb-connection-length]").FillAsync("120");
        await page.Locator("[data-pcb-connection-length]").PressAsync("Tab");
        await SavedAsync(page);

        // D35: the page to make it by.
        var drawing = await page.RunAndWaitForDownloadAsync(() => page.Locator("[data-pcb-connection-draw]").ClickAsync(), new() { Timeout = Timeout });
        drawing.SuggestedFilename.Should().Be("Chain-J1 – J2.pdf");
        var pdf = await File.ReadAllBytesAsync(await drawing.PathAsync());
        Encoding.ASCII.GetString(pdf, 0, 5).Should().Be("%PDF-");

        // D34: both boards on one panel, kept with the design.
        await CommandAsync(page, "PCBPANEL");
        await Pw.Expect(page.Locator("[data-pcb-panel-board]")).ToHaveCountAsync(2, new() { Timeout = Timeout });
        var keep = page.Locator("[data-pcb-panel-apply]");
        await Pw.Expect(keep).ToBeEnabledAsync(new() { Timeout = Timeout });
        await keep.ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-panel]")).ToBeHiddenAsync(new() { Timeout = Timeout });
        await SavedAsync(page);

        // Its files are those of one board.
        var panel = await MakeFilesAsync(page, null);
        panel.Name.Should().StartWith("Chain-panel-");
        panel.Files.All(name => !name.Contains('/')).Should().BeTrue("the panel is one board");
        panel.Files.Count(name => name.EndsWith("-Edge_Cuts.gbr", StringComparison.Ordinal)).Should().Be(1);

        // D32: each board by itself, with the cable's drawing and what it is made of beside them.
        var all = await MakeFilesAsync(page, "All boards");
        foreach (var folder in new[] { "Board 1/", "Board 2/", "cables/" })
            all.Files.Any(name => name.StartsWith(folder, StringComparison.Ordinal)).Should().BeTrue($"the zip has the folder {folder}");
        all.Files.Should().Contain("cables/Chain-cables.csv");
        all.Files.Count(name => name.StartsWith("cables/", StringComparison.Ordinal) && name.EndsWith(".pdf", StringComparison.Ordinal)).Should().Be(1);
    }

    /// <summary>The fab's zip: its name and the names of its files. <paramref name="what"/>: what it is made for; null for what the form starts with.</summary>
    private static async Task<(string Name, List<string> Files)> MakeFilesAsync(IPage page, string? what)
    {
        await CommandAsync(page, "FAB");
        var make = page.Locator("[data-pcb-fab-make]");
        await Pw.Expect(make).ToBeEnabledAsync(new() { Timeout = Timeout });
        if (what is not null)
            await page.Locator("[data-pcb-fab-board] select").SelectOptionAsync(new SelectOptionValue { Label = what });
        var download = await page.RunAndWaitForDownloadAsync(() => make.ClickAsync(), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-fab]")).ToBeHiddenAsync(new() { Timeout = Timeout });
        using var archive = new ZipArchive(new MemoryStream(await File.ReadAllBytesAsync(await download.PathAsync())), ZipArchiveMode.Read);
        return (download.SuggestedFilename, archive.Entries.Select(entry => entry.FullName).ToList());
    }

    private static ILocator BoardRow(IPage page, string name) => page.Locator($"[data-pcb-board-row='{name}']");

    private static async Task RenameBoardAsync(IPage page, string from, string to)
    {
        await BoardRow(page, from).Locator("button.icon").First.ClickAsync();
        await page.Locator("[data-pcb-board-form-name]").FillAsync(to);
        await page.Locator("[data-pcb-board-form-apply]").ClickAsync();
    }

    [Fact]
    public async Task Two_tabs_edit_one_design_at_once_each_its_own_board()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-two-tabs")).Page;
        await ImportDesignAsync(page, "Chain.sch", MercatorPcbWorkflowTests.Schematic);
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        await page.Locator("[data-pcb-new-board]").ClickAsync();
        await page.Locator("[data-pcb-board-form-name]").FillAsync("Display");
        await page.Locator("[data-pcb-board-form-apply]").ClickAsync();
        await Pw.Expect(LayoutTab(page, "Display")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);
        await LayoutTab(page, "Board 1").ClickAsync();
        await WaitForViewerAsync(page);

        // D40: the first tab has everything, and a board it does not look at goes to the second one without a question.
        var second = await page.Context.NewPageAsync();
        await second.SetViewportSizeAsync(page.ViewportSize!.Width, page.ViewportSize.Height);
        await second.GotoAsync(page.Url);
        await WaitForViewerAsync(second);
        await LayoutTab(second, "Display").ClickAsync();
        await WaitForViewerAsync(second);
        await second.Locator("[data-viewer-edit-here]").ClickAsync();
        await SavedAsync(second);
        await Pw.Expect(page.Locator("[data-viewer-hand-over]")).ToHaveCountAsync(0);
        var elsewhere = page.Locator("[data-viewer-part-elsewhere]");
        await Pw.Expect(LayoutTab(page, "Display").Locator(elsewhere)).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(LayoutTab(page, "Board 1").Locator(elsewhere)).ToHaveCountAsync(0);

        // Both draw at once: the first one an edge for its board, the second one another.
        foreach (var tab in new[] { page, second })
        {
            var edge = tab.Locator("[data-layer='Edge.Cuts'] [data-layer-choose]");
            await edge.ClickAsync();
            await Pw.Expect(edge).ToHaveAttributeAsync("aria-pressed", "true", new() { Timeout = Timeout });
        }
        await Task.WhenAll(RunAsync(page, "L", "0,0", "60,0", "60,40", "C"), RunAsync(second, "L", "0,0", "30,0", "30,20", "C"));
        foreach (var tab in new[] { page, second })
        {
            await Pw.Expect(Todo(tab, "outline")).ToContainTextAsync("The outline is closed", new() { Timeout = Timeout });
            await SavedAsync(tab);
        }

        // Each changes the board that the other one has: it is lent for that one change, and goes back.
        await Task.WhenAll(RenameBoardAsync(page, "Display", "Front"), RenameBoardAsync(second, "Board 1", "Main"));
        foreach (var tab in new[] { page, second })
        {
            await Pw.Expect(BoardRow(tab, "Front")).ToHaveCountAsync(1, new() { Timeout = Timeout });
            await Pw.Expect(BoardRow(tab, "Main")).ToHaveCountAsync(1, new() { Timeout = Timeout });
            await SavedAsync(tab);
        }
        await Pw.Expect(LayoutTab(page, "Front").Locator(elsewhere)).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await Pw.Expect(LayoutTab(second, "Main").Locator(second.Locator("[data-viewer-part-elsewhere]"))).ToHaveCountAsync(1, new() { Timeout = Timeout });

        // What the other did is there, and the last one at it gets the whole design back.
        await second.CloseAsync();
        await Pw.Expect(LayoutTab(page, "Front").Locator(elsewhere)).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await LayoutTab(page, "Front").ClickAsync();
        await WaitForViewerAsync(page);
        await Pw.Expect(Todo(page, "outline")).ToContainTextAsync("The outline is closed", new() { Timeout = Timeout });
        await SavedAsync(page);
    }
}

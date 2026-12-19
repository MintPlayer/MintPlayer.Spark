using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// One schematic on two boards (<c>docs/mercator_multi_board_PRD.md</c> M1 and M2): a board beside the first, a part sent to it from the list of waiting
/// parts, the connection Mercator makes for the nets that cross, and all of it there again after a reload.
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
}

using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// A board's links end to end (<c>docs/mercator_pcb_PRD.md</c> §5.8 J8). An enclosure drawing gets a rectangle; a PCB design takes its
/// edge from it with OUTLINE's Drawing option, and the Links window shows the link up to date. Frozen, the link waits while the
/// drawing changes; taken up again, it shows that updates wait, and Update now brings it up to date. The drawing then shows the board
/// with XREF, and the two links settle: the board's update copies nothing new, so the reference stays up to date (the settle rule).
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbLinksTests : MercatorBrowserTest
{
    private const string Enclosure = "E2E enclosure";
    private const string Design = "PCB design";

    public MercatorPcbLinksTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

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

    /// <summary>The Links window's row of a source, of one kind.</summary>
    private static ILocator Link(IPage page, string source, string kind)
        => page.Locator($"[data-links] [data-link-row='{source}'][data-link-kind='{kind}']");

    private static async Task OpenLinksAsync(IPage page)
    {
        await CommandAsync(page, "LINKS");
        await Pw.Expect(page.Locator("[data-links], [data-links-none]").First).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    private static async Task ChooseSourceAsync(IPage page, string name)
    {
        await Pw.Expect(page.Locator("[data-link-source]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator($"[data-link-source-row='{name}'] [data-link-source-choose]").ClickAsync();
        await Pw.Expect(page.Locator("[data-link-source]")).ToBeHiddenAsync(new() { Timeout = Timeout });
    }

    private async Task OpenAsync(IPage page, string url)
    {
        await page.GotoAsync(url);
        await WaitForViewerAsync(page);
    }

    [Fact]
    public async Task A_board_takes_its_edge_from_a_drawing_and_the_two_links_settle()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-links")).Page;

        // The enclosure: a new drawing (in metres) with a 40 × 30 mm rectangle.
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "New");
        await page.Locator("spark-po-form input#Name").FillAsync(Enclosure);
        await page.Locator("spark-po-form button[type='submit']").ClickAsync();
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        var enclosure = page.Url;
        await CommandAsync(page, "REC");
        await AnswerAsync(page, "0,0", "0.04,0.03");
        await SavedAsync(page);

        // J6: the board's edge is the rectangle, taken with OUTLINE's Drawing option; the board is in millimetres.
        await page.GotoAsync("/query/my-pcb-designs");
        await RunActionAsync(page, "NewPcbDesign");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        var design = page.Url;
        await LayoutTab(page, "PCB layout").ClickAsync();
        await WaitForViewerAsync(page);
        // The board says it has no outline yet, and its "From a drawing…" is OUTLINE with that option (command UI PRD D7).
        await Pw.Expect(page.Locator("[data-pcb-outline-hint='empty']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-outline-hint-drawing]").ClickAsync();
        await ChooseSourceAsync(page, Enclosure);
        await AnswerAsync(page, "20,15", "");
        await SavedAsync(page);

        // J7: the Links window lists the link, up to date; frozen, it takes no updates.
        await OpenLinksAsync(page);
        var outline = Link(page, Enclosure, "boardOutline");
        await Pw.Expect(outline).ToHaveAttributeAsync("data-link-state", "upToDate", new() { Timeout = Timeout });
        await outline.Locator("[data-link-freeze]").ClickAsync();
        await Pw.Expect(outline).ToHaveAttributeAsync("data-link-state", "frozen", new() { Timeout = Timeout });
        await SavedAsync(page);

        // The enclosure changes: a line beside the rectangle.
        await OpenAsync(page, enclosure);
        await CommandAsync(page, "L");
        await AnswerAsync(page, "0.05,0", "0.06,0.01", "");
        await SavedAsync(page);

        // Frozen, the link stays as it is when the board opens; taken up again it shows that updates wait, and Update now copies.
        await OpenAsync(page, design);
        await OpenLinksAsync(page);
        await Pw.Expect(outline).ToHaveAttributeAsync("data-link-state", "frozen", new() { Timeout = Timeout });
        await outline.Locator("[data-link-freeze]").ClickAsync();
        await Pw.Expect(outline).ToHaveAttributeAsync("data-link-state", "waiting", new() { Timeout = Timeout });
        await outline.Locator("[data-link-update]").ClickAsync();
        await Pw.Expect(outline).ToHaveAttributeAsync("data-link-state", "upToDate", new() { Timeout = Timeout });
        await SavedAsync(page);

        // J5: the enclosure shows the board with XREF: its edge, holes and connectors, read-only.
        await OpenAsync(page, enclosure);
        await CommandAsync(page, "XREF");
        await ChooseSourceAsync(page, Design);
        await IdleAsync(page);
        await SavedAsync(page);
        await OpenLinksAsync(page);
        var reference = Link(page, Design, "reference");
        await Pw.Expect(reference).ToHaveAttributeAsync("data-link-state", "upToDate", new() { Timeout = Timeout });

        // The settle rule: the reference changed the enclosure's entities, so the board updates when it opens, but it copies nothing
        // new; the enclosure's reference therefore stays up to date, and neither link wakes the other again.
        List<IWebSocket> sockets = [];
        page.WebSocket += (_, socket) => sockets.Add(socket);
        await OpenAsync(page, design);
        await OpenLinksAsync(page);
        await Pw.Expect(outline).ToHaveAttributeAsync("data-link-state", "upToDate", new() { Timeout = Timeout });
        await SavedAsync(page);
        // docs/spark_live_channels_PRD.md D1: one socket for the bell, the design, the drawing its edge comes from, and that same drawing as its enclosure.
        sockets.Where(socket => !socket.IsClosed).Select(socket => new Uri(socket.Url).AbsolutePath).Should().Equal("/spark/live");
        await OpenAsync(page, enclosure);
        await OpenLinksAsync(page);
        await Pw.Expect(reference).ToHaveAttributeAsync("data-link-state", "upToDate", new() { Timeout = Timeout });
    }
}

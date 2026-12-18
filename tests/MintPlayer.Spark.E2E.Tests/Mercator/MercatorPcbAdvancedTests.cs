using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// P6's advanced layout end to end (<c>docs/mercator_pcb_PRD.md</c> §5.9 A11): on the board a keep-out, the stack-up's form with its
/// impedance, an assembly variant and the Lengths window; in the schematic a hierarchical label on a second sheet and the sheet symbol
/// that stands for it, which a missing sheet's name refuses.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorPcbAdvancedTests : MercatorBrowserTest
{
    public MercatorPcbAdvancedTests(MercatorE2ECollectionFixture fixture) : base(fixture)
    {
    }

    /// <summary>
    /// The prompt is back to idle: the command ended. If it does not, the failure carries what the command line showed, line by line with
    /// its prompt and time (<see cref="MercatorBrowserTest.RecordCommandLinesAsync"/>): CI saw HLABEL's prompt where SHEETSYMBOL's end
    /// was waited for, which no local run showed (PRD §9).
    /// </summary>
    private static async Task IdleAsync(IPage page)
    {
        try
        {
            await Pw.Expect(page.Locator("[data-viewer-command-prompt]")).ToHaveTextAsync("›", new() { Timeout = Timeout });
        }
        catch (PlaywrightException exception)
        {
            throw new PlaywrightException($"The command did not end. The command line showed: {await RecordedCommandLinesAsync(page)}", exception);
        }
    }

    /// <summary>The prompt asks something: the command waits for an answer.</summary>
    private static Task AskingAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-command-prompt]")).Not.ToHaveTextAsync("›", new() { Timeout = Timeout });

    private static ILocator LayoutTab(IPage page, string name)
        => page.Locator("[data-viewer-layouts] [data-layout]").Filter(new() { HasTextRegex = new Regex($"^\\s*{Regex.Escape(name)}\\s*$") });

    /// <summary>Each line typed once the prompt asks for it, then the command is idle again.</summary>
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
    public async Task A_keep_out_the_stack_up_a_variant_and_a_hierarchical_sheet()
    {
        var page = (await SignInNewUserAsync(Devices["desktop"], "pcb-advanced")).Page;

        await page.GotoAsync("/query/my-pcb-designs");
        await RunActionAsync(page, "NewPcbDesign");
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await RecordCommandLinesAsync(page);

        // The board's edge, and A8's keep-out in it: two corners, its flags as KEEPOUT starts them. The design opened on its schematic, and
        // OUTLINE goes to the board by itself (command UI PRD D6).
        await CommandAsync(page, "OUTLINE");
        await Pw.Expect(LayoutTab(page, "PCB layout")).ToHaveAttributeAsync("aria-current", "true", new() { Timeout = Timeout });
        await AnswerAsync(page, "0,0", "40,30");
        await SavedAsync(page);
        await CommandAsync(page, "KEEPOUT");
        await AnswerAsync(page, "5,5", "15,15");
        await SavedAsync(page);

        // A4: the stack-up's form opens with the board's (the generic one), works out an impedance, and applies it as the design's own.
        await CommandAsync(page, "STACKUP");
        var stackup = page.Locator("[data-pcb-stackup]");
        await Pw.Expect(stackup).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-pcb-stackup-answer]")).ToContainTextAsync("Ω", new() { Timeout = Timeout });
        var applyStackup = page.Locator("[data-pcb-stackup-apply]");
        await Pw.Expect(applyStackup).ToBeEnabledAsync(new() { Timeout = Timeout });
        await applyStackup.ClickAsync();
        await Pw.Expect(stackup).ToBeHiddenAsync(new() { Timeout = Timeout });
        await IdleAsync(page);
        await SavedAsync(page);

        // A10: an assembly variant, made in its form.
        await CommandAsync(page, "VARIANTS");
        var variants = page.Locator("[data-pcb-variants]");
        await Pw.Expect(variants).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-variants-new-name]").FillAsync("Lite");
        await page.Locator("[data-pcb-variants-add]").ClickAsync();
        await Pw.Expect(page.Locator("[data-pcb-variants-name]")).ToHaveValueAsync("Lite", new() { Timeout = Timeout });
        await page.Locator("[data-pcb-variants-apply]").ClickAsync();
        await Pw.Expect(variants).ToBeHiddenAsync(new() { Timeout = Timeout });
        await IdleAsync(page);
        await SavedAsync(page);

        // A8: the Lengths window, with no group or pair yet.
        await CommandAsync(page, "LENGTHS");
        await Pw.Expect(page.Locator("[data-pcb-lengths-none]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator("[data-pcb-lengths-close]").ClickAsync();
        await IdleAsync(page);

        // A9: a second sheet with a hierarchical label; on the first, the sheet symbol that stands for it.
        await CommandAsync(page, "NEWSHEET");
        var sheetForm = page.Locator("[data-sheet-dialog]");
        await Pw.Expect(sheetForm).ToBeVisibleAsync(new() { Timeout = Timeout });
        var child = await page.Locator("[data-sheet-name]").InputValueAsync();
        await page.Locator("[data-sheet-apply]").ClickAsync();
        await Pw.Expect(sheetForm).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await LayoutTab(page, child).ClickAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "HLABEL");
        await AnswerAsync(page, "CLK", "50.8,50.8", "");
        await SavedAsync(page);

        await LayoutTab(page, "Sheet 1").ClickAsync();
        await WaitForViewerAsync(page);
        // A sheet the design does not have is refused: NEWSHEET makes it first.
        await CommandAsync(page, "SHEETSYMBOL");
        await AnswerAsync(page, "No such sheet", "25.4,25.4", "76.2,63.5");
        await Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync("no sheet of that name", new() { Timeout = Timeout });
        await CommandAsync(page, "SHEETSYMBOL");
        await AnswerAsync(page, child, "25.4,25.4", "76.2,63.5");
        await SavedAsync(page);
    }
}

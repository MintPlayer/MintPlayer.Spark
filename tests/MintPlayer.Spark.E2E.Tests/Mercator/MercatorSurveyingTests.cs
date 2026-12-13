using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// Surveying, end to end (<c>docs/mercator_surveying_PRD.md</c>): a coordinate list becomes survey points with their lines, which
/// are still there, and can be copied, once the drawing is opened again (D7 to D16); and a drawing converted to Lambert 2008 goes
/// back to Lambert 72 through the snapshot that was taken before it (D25). Invented coordinates.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorSurveyingTests : MercatorBrowserTest
{
    public MercatorSurveyingTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>line.dxf, uploaded and open for editing. It lies in Lambert 72.</summary>
    private async Task<IPage> OpenAsync(string name)
    {
        var page = await SignedInPageAsync(Devices["desktop"], name);
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await SavedAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-crs='EPSG:31370']")).ToBeVisibleAsync();
        return page;
    }

    private static Task SavedAsync(IPage page)
        => Pw.Expect(page.Locator("[data-viewer-save]")).ToHaveAttributeAsync("data-viewer-save", "saved", new() { Timeout = Timeout });

    /// <summary>Types a line into the command line and presses Enter (the strip is shown first, as a user would).</summary>
    private static async Task CommandAsync(IPage page, string text)
    {
        var shown = page.Locator("[data-viewer-command-shown]");
        if (await shown.CountAsync() == 0) await page.Locator("[data-viewer-command-toggle]").ClickAsync();
        await Pw.Expect(shown).ToHaveCountAsync(1);
        var input = page.Locator("[data-viewer-command-input]");
        await input.FillAsync(text);
        await input.PressAsync("Enter");
    }

    private static Task SaidAsync(IPage page, string pattern)
        => Pw.Expect(page.Locator("[data-viewer-command-lines]")).ToContainTextAsync(new Regex(pattern), new() { Timeout = Timeout });

    [Fact]
    public async Task A_coordinate_list_becomes_points_and_lines_that_can_be_copied_after_opening_the_drawing_again()
    {
        var page = await OpenAsync("survey");
        await CommandAsync(page, "importPoints");
        await page.Locator("[data-import-points-file]").SetInputFilesAsync(new FilePayload
        {
            Name = "survey.csv",
            MimeType = "text/csv",
            Buffer = Encoding.ASCII.GetBytes("1;152001.00;168004.00;21.10;gbs\n2;152008.00;168004.00;21.12;gb\n3;152008.00;168009.00;21.15;gb\n4;152001.00;168009.00;21.11;gbc\n5;152004.00;168011.00;21.30;v\n"),
        });
        await Pw.Expect(page.Locator("[data-import-points-preview] tbody tr")).ToHaveCountAsync(5, new() { Timeout = Timeout });
        await page.Locator("[data-import-points-start]").ClickAsync();
        await SaidAsync(page, @"5 points imported\.");
        await SavedAsync(page);

        // The symbols of the points come from the drawing's blocks, which are read again here. Copying them failed without a word
        // once, for every block of a drawing that had been opened again.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "selectAll");
        await CommandAsync(page, "clipboardCopy");
        await SaidAsync(page, @"\d+ shapes copied\.");
        await CommandAsync(page, "clipboardPaste");
        await SaidAsync(page, @"\d+ shapes pasted\.");
        await SavedAsync(page);
    }

    [Fact]
    public async Task A_drawing_converted_to_Lambert_2008_goes_back_through_the_snapshot_taken_before_it()
    {
        var page = await OpenAsync("convert");
        await CommandAsync(page, "convertCrs");
        await page.Locator("[data-convert-start]").ClickAsync();
        // Nothing is replaced until the user has seen what the conversion did.
        await Pw.Expect(page.Locator("[data-convert-report]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-convert-refused]")).ToHaveCountAsync(0);
        await page.Locator("[data-convert-replace]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-crs='EPSG:3812']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await WaitForViewerAsync(page);

        await page.Locator("[data-viewer-snapshots]").ClickAsync();
        await page.Locator("[data-snapshot-restore]").First.ClickAsync();
        await page.Locator("[data-snapshot-confirm]").ClickAsync();
        await Pw.Expect(page.Locator("[data-viewer-crs='EPSG:31370']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
    }
}

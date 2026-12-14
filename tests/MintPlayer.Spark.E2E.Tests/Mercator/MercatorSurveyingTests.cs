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
/// back to Lambert 72 through the snapshot that was taken before it (D25). And Upload takes a survey
/// (<c>docs/mercator_survey_upload_PRD.md</c>): what has to be checked is said at once, and stays marked in the drawing. Invented
/// coordinates.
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
    public async Task An_uploaded_job_says_what_to_check_and_its_points_keep_their_marks_until_they_are_checked()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "job");
        await page.GotoAsync("/query/my-drawings");
        // A free station that is sure, and a station on one of two nails with the same name, so its point is not.
        var job = Convert.FromBase64String(await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Mercator", "Fixtures", "survey.job.txt")));
        await UploadAsync(page, new FilePayload { Name = "Street 1.job", MimeType = "application/octet-stream", Buffer = job });

        // The drawing does not open by itself: what there is to know of it would be gone before it was read (D7).
        var result = page.Locator("[data-upload-result]");
        await Pw.Expect(result).ToContainTextAsync("a drawing with 7 points", new() { Timeout = Timeout });
        await Pw.Expect(result).ToContainTextAsync("Two nails have the name of these stations");
        await result.Locator("[data-upload-result-open]").ClickAsync();
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);

        var notice = page.Locator("[data-viewer-doubts]");
        await Pw.Expect(notice).ToContainTextAsync("1 point has a mark", new() { Timeout = Timeout });
        await notice.Locator("[data-viewer-doubts-show]").ClickAsync();
        await Pw.Expect(page.Locator("[data-points-count]")).ToContainTextAsync("1", new() { Timeout = Timeout });
        await page.Locator("[data-points-select-all]").ClickAsync();
        await page.Locator("[data-points-checked]").ClickAsync();
        await Pw.Expect(page.Locator("[data-points-doubtful]")).ToHaveCountAsync(0, new() { Timeout = Timeout });
        await SavedAsync(page);

        // Checked is checked: nothing to look at when it is opened again, in a list that still has every point.
        await page.ReloadAsync();
        await WaitForViewerAsync(page);
        await CommandAsync(page, "points");
        await Pw.Expect(page.Locator("[data-points-count]")).ToContainTextAsync("7", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-points-doubtful]")).ToHaveCountAsync(0);
        await Pw.Expect(page.Locator("[data-viewer-doubts]")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task Upload_reads_a_survey_by_its_content_and_refuses_a_list_without_making_a_drawing()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "content");
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, new FilePayload { Name = "points.csv", MimeType = "text/csv", Buffer = Encoding.ASCII.GetBytes("1;152001.00;168004.00;21.10\n") });
        await Pw.Expect(page.Locator("bs-file-manager")).ToContainTextAsync("This file is text, and no drawing or survey", new() { Timeout = Timeout });

        // Trimble Business Center keeps a JobXML without an extension. With nothing to check, its drawing opens as any other does.
        const string jobXml = """
            <?xml version="1.0" encoding="UTF-8"?><JOBFile jobName="a" version="5.72">
            <FieldBook><PointRecord ID="00000001" TimeStamp="2026-01-02T10:00:00"><Name>1</Name><Method>DirectReading</Method><SurveyMethod>Fix</SurveyMethod></PointRecord></FieldBook>
            <Reductions><Point><ID>00000001</ID><Name>1</Name><Code></Code><SurveyMethod>Fix</SurveyMethod><Grid><North>170000</North><East>150000</East><Elevation>12.5</Elevation></Grid></Point></Reductions>
            </JOBFile>
            """;
        await UploadAsync(page, new FilePayload { Name = "Street 2", MimeType = "application/octet-stream", Buffer = Encoding.UTF8.GetBytes(jobXml) });
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        await Pw.Expect(page.Locator("[data-viewer-crs='EPSG:31370']")).ToBeVisibleAsync();
        await page.GotoAsync("/query/my-drawings");
        await Pw.Expect(page.Locator("bs-file-manager")).ToContainTextAsync("Street 2", new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("bs-file-manager")).Not.ToContainTextAsync("points");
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

using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// My drawings as a file manager (<c>docs/mercator_drawing_folders_PRD.md</c> M4): a folder made, renamed and filled in the
/// page, and the server holding what the page shows.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorLibraryTests : MercatorBrowserTest
{
    public MercatorLibraryTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>The fields of a stored drawing or folder this class reads.</summary>
    private sealed class Stored
    {
        public string? Name { get; set; }
        public string? FolderId { get; set; }
        public string? ParentId { get; set; }
    }

    [Fact]
    public async Task A_folder_is_made_renamed_and_filled_in_the_file_manager()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "library");
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        // The route's id is the drawing's id (`/d/drawings%2F{key}`); its key is the part after the slash.
        var drawingId = $"drawings/{Uri.UnescapeDataString(new Uri(page.Url).AbsolutePath).Split('/')[^1]}";

        await page.GotoAsync("/query/my-drawings");
        var library = page.Locator("bs-file-manager");
        var drawing = library.Locator($"tbody tr[data-row-key='{drawingId}']");
        await Pw.Expect(drawing).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(library.Locator("[role='treeitem'][data-node-id='shared']")).ToBeVisibleAsync();

        // New folder: the view's own dialog asks the name. The row keeps a provisional id until the library loads again.
        await library.Locator("[data-fm-command='newFolder']").ClickAsync();
        await page.Locator("[data-library-prompt]").FillAsync("Survey 2026");
        await page.Locator("[data-library-dialog-ok]").ClickAsync();
        var folder = library.Locator("tbody tr[data-row-key^='folders/']", new() { HasText = "Survey 2026" });
        await Pw.Expect(folder).ToBeVisibleAsync(new() { Timeout = Timeout });
        var folderId = (await folder.GetAttributeAsync("data-row-key"))!;

        // Rename it in its row. A folder has no link, so a click on it selects it.
        await folder.ClickAsync();
        await library.Locator("[data-fm-command='rename']").ClickAsync();
        var editor = library.Locator($".rename-input[data-fm-rename='{folderId}']");
        await editor.FillAsync("Survey 2027");
        await editor.PressAsync("Enter");
        await StoredAsync(folderId, stored => stored.Name == "Survey 2027", "the folder renamed");

        // Cut the drawing, open the folder from the tree, paste. The drawing's name is a link, its last cell is not.
        await drawing.Locator("td").Last.ClickAsync();
        await library.Locator("[data-fm-command='cut']").ClickAsync();
        await library.Locator($"[role='treeitem'][data-node-id='{folderId}']").ClickAsync();
        await page.WaitForURLAsync(new Regex($"parentId={Regex.Escape(Uri.EscapeDataString(folderId))}"), new() { Timeout = Timeout });
        await library.Locator("[data-fm-command='paste']").ClickAsync();
        await StoredAsync(drawingId, stored => stored.FolderId == folderId, "the drawing filed in the folder");

        // A fresh load opens the folder the URL names, with the drawing in it.
        await page.ReloadAsync();
        var inFolder = page.Locator($"bs-file-manager [data-fm-content][data-fm-folder='{folderId}'] tbody tr[data-row-key='{drawingId}']");
        await Pw.Expect(inFolder).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>Waits until the stored document <paramref name="id"/> satisfies <paramref name="holds"/>: the page shows a change before it is saved.</summary>
    private async Task StoredAsync(string id, Func<Stored, bool> holds, string what)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        while (await Fixture.Host.LoadAsync<Stored>(id) is not { } stored || !holds(stored))
        {
            if (DateTime.UtcNow > deadline) throw new Xunit.Sdk.XunitException($"Timed out waiting for {what}.");
            await Task.Delay(100);
        }
    }
}

using System.Text.RegularExpressions;
using System.Web;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// My drawings as a file manager (<c>docs/mercator_drawing_folders_PRD.md</c> M4, M5): a folder made, renamed and filled in
/// the page, uploads into folders, and the server holding what the page shows.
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
        await UploadAsync(page, LineFile());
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

    [Fact]
    public async Task A_drawing_uploaded_inside_a_folder_is_filed_there_and_opens()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "library-in-folder");
        await page.GotoAsync("/query/my-drawings");
        var library = page.Locator("bs-file-manager");
        var newFolder = library.Locator("[data-fm-command='newFolder']");
        await Pw.Expect(newFolder).ToBeEnabledAsync(new() { Timeout = Timeout });
        await newFolder.ClickAsync();
        await page.Locator("[data-library-prompt]").FillAsync("Survey 2026");
        await page.Locator("[data-library-dialog-ok]").ClickAsync();
        // The folder keeps a provisional id until the library loads again.
        var folder = library.Locator("[role='treeitem'][data-node-id^='folders/']", new() { HasText = "Survey 2026" });
        await Pw.Expect(folder).ToBeVisibleAsync(new() { Timeout = Timeout });
        var folderId = (await folder.GetAttributeAsync("data-node-id"))!;
        await folder.ClickAsync();
        await page.WaitForURLAsync(new Regex($"parentId={Regex.Escape(Uri.EscapeDataString(folderId))}"), new() { Timeout = Timeout });

        // Upload in the open folder: the create files the drawing there (D16), and the one drawing opens (D7).
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);
        var drawingId = $"drawings/{Uri.UnescapeDataString(new Uri(page.Url).AbsolutePath).Split('/')[^1]}";
        (await Fixture.Host.LoadAsync<Stored>(drawingId))!.FolderId.Should().Be(folderId, "the upload filed the drawing in the open folder");
    }

    [Fact]
    public async Task A_library_uploads_into_one_new_folder_of_its_style_drawings_which_opens()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "library-lib");
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LibraryFile());

        // A style drawing per group (styles PRD D48), all in a new folder named after the file. It opens once the last group
        // is imported (D7): 19 imports, one at a time.
        await page.WaitForURLAsync(new Regex("parentId=folders"), new() { Timeout = Timeout * 4 });
        var folderId = HttpUtility.ParseQueryString(new Uri(page.Url).Query)["parentId"]!;
        var folder = await Fixture.Host.LoadAsync<Stored>(folderId);
        folder!.Name.Should().Be("PYTHAGOR", "the folder is named after the library");
        folder.ParentId.Should().BeNull("a library uploaded at Home makes its folder there");

        var rows = page.Locator($"bs-file-manager [data-fm-content][data-fm-folder='{folderId}'] tbody tr[data-row-key^='drawings/']");
        await Pw.Expect(rows).ToHaveCountAsync(LibraryGroups, new() { Timeout = Timeout });
        foreach (var drawingId in await rows.EvaluateAllAsync<string[]>("rows => rows.map((row) => row.dataset.rowKey)"))
        {
            (await Fixture.Host.LoadAsync<Stored>(drawingId))!.FolderId.Should().Be(folderId, $"{drawingId} is one of the library's style drawings");
        }
    }

    /// <summary>The groups of <see cref="LibraryFile"/>: a style drawing each.</summary>
    private const int LibraryGroups = 19;

    /// <summary>The owner's <c>PYTHAGOR.LIB</c>, the library the styles work was built on, copied beside the tests.</summary>
    private static FilePayload LibraryFile() => new()
    {
        Name = "PYTHAGOR.LIB",
        MimeType = "application/octet-stream",
        Buffer = File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "Mercator", "Fixtures", "PYTHAGOR.LIB")),
    };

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

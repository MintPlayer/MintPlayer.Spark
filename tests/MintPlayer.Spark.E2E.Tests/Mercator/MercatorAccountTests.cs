using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// What Mercator keeps for an account, end to end (<c>docs/mercator_PRD.md</c> §5.26, §5.27):
/// <list type="bullet">
///   <item>an upload cancelled mid-import leaves no drawing;</item>
///   <item>the drawing caches are emptied when the account signs out;</item>
///   <item>the legal pages are the server's, linked from the footer;</item>
///   <item>deleting an account deletes its drawings.</item>
/// </list>
/// These were the plan's open browser checks. Each absence is a point load of the document, after a control that it
/// existed: an index query would pass whether or not it was deleted.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorAccountTests : MercatorBrowserTest
{
    /// <summary>How many files the viewer's cache holds (<c>mercator-view</c> in the origin's private file system).</summary>
    private const string CachedFiles = """
        async () => {
          const root = await navigator.storage.getDirectory();
          let directory;
          try {
            directory = await root.getDirectoryHandle('mercator-view');
          } catch {
            return 0;
          }
          let count = 0;
          for await (const _ of directory.keys()) count++;
          return count;
        }
        """;

    /// <summary>Whose the caches are: a hash of the user name, or of "anonymous" (<c>drawing-cache-scope.ts</c>).</summary>
    private const string CacheOwner = "() => localStorage.getItem('mercator-cache-owner')";

    public MercatorAccountTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    [Fact]
    public async Task An_upload_cancelled_mid_import_leaves_no_drawing()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "cancel");
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");

        var created = page.WaitForResponseAsync(
            response => response.Request.Method == "POST" && response.Url.EndsWith("/api/mercator/drawings", StringComparison.Ordinal),
            new() { Timeout = Timeout });
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(ManyLinesFile(200_000));
        var key = (await (await created).JsonAsync())!.Value.GetProperty("key").GetString()!;
        var id = $"Drawings/{key}";
        (await Fixture.Host.LoadAsync<object>(id)).Should().NotBeNull("the upload made the drawing it imports into");

        // Cancel while the import runs.
        var running = page.Locator("[data-spark-file-task='running'] .spark-progress-phase[data-state='active']");
        await Pw.Expect(running).ToBeVisibleAsync(new() { Timeout = Timeout });
        await page.Locator(".spark-file-task-cancel").ClickAsync();

        // The dialog answers once the task has settled and removed what it made.
        await Pw.Expect(page.Locator(".spark-file-task")).ToBeHiddenAsync(new() { Timeout = Timeout });
        page.Url.Should().NotContain("/d/", "a cancel ends the action quietly");
        (await Fixture.Host.LoadAsync<object>(id)).Should().BeNull("a cancelled upload deletes the drawing it made");
    }

    [Fact]
    public async Task The_drawing_caches_are_emptied_when_the_account_signs_out()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "cache");
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-viewer-status='ready']")).ToBeVisibleAsync(new() { Timeout = Timeout });

        // The control: opening the drawing kept its cells in the viewer's cache, recorded as this account's.
        await page.WaitForFunctionAsync($"async () => (await ({CachedFiles})()) > 0", null, new() { Timeout = Timeout });
        var owner = await page.EvaluateAsync<string?>(CacheOwner);
        owner.Should().NotBeNull("the cache records whose it is");

        // The editor is a full-screen page; the shell's auth bar signs out.
        await page.GotoAsync("/home");
        await page.Locator(".spark-auth-bar-logout").ClickAsync();

        await page.WaitForFunctionAsync($"async () => (await ({CachedFiles})()) === 0", null, new() { Timeout = Timeout });
        (await page.EvaluateAsync<string?>(CacheOwner)).Should().NotBe(owner, "the caches now belong to nobody signed in");
    }

    [Fact]
    public async Task The_legal_pages_are_the_servers_and_the_footer_links_them()
    {
        var page = await NewPageAsync(Devices["desktop"]);
        await page.GotoAsync("/home");
        var links = page.Locator("[data-legal-links] a");
        await Pw.Expect(links).ToHaveCountAsync(3, new() { Timeout = Timeout });
        (await links.EvaluateAllAsync<string[]>("links => links.map((a) => a.getAttribute('href'))"))
            .Should().Equal("/privacy", "/terms", "/about");

        await links.First.ClickAsync();
        await LoadedAsync(page, new Regex("/privacy$"));
        await Pw.Expect(page.Locator("h1")).ToHaveTextAsync("Privacy policy");
        // The server's page, not the app's: it runs no script.
        (await page.Locator("script").CountAsync()).Should().Be(0);

        foreach (var (path, title) in new[] { ("/terms", "Terms of use"), ("/about", "About Mercator") })
        {
            var response = await page.GotoAsync(path);
            response!.Status.Should().Be(200);
            await Pw.Expect(page.Locator("h1")).ToHaveTextAsync(title);
            (await page.Locator("script").CountAsync()).Should().Be(0);
        }

        // The About page credits NGI's grid (D20, §5.25).
        await Pw.Expect(page.Locator("a[href='https://creativecommons.org/licenses/by/4.0/']").First).ToBeVisibleAsync();
    }

    [Fact]
    public async Task Deleting_the_account_deletes_its_drawings()
    {
        var user = await SignInNewUserAsync(Devices["desktop"], "leaver");
        var page = user.Page;
        await page.GotoAsync("/query/my-drawings");
        await RunActionAsync(page, "UploadDrawing");
        await page.Locator(".spark-file-task input[type='file']").SetInputFilesAsync(LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });

        // The viewer's path names the drawing by its document id (/d/Drawings%2F<key>).
        var id = Uri.UnescapeDataString(new Uri(page.Url).AbsolutePath["/d/".Length..]);
        (await Fixture.Host.LoadAsync<object>(id)).Should().NotBeNull("the upload made the drawing");
        (await Fixture.Host.LoadAsync<object>(user.UserId)).Should().NotBeNull("the account exists");

        await page.GotoAsync("/account/personal-data");
        var form = page.Locator("bs-form:has(.spark-delete-account)");
        await form.Locator("#deletePassword").FillAsync(user.Password);
        await form.Locator("input[type='checkbox']").CheckAsync();
        await form.Locator(".spark-delete-account").ClickAsync();
        await page.WaitForURLAsync(url => !url.Contains("/account", StringComparison.Ordinal), new() { Timeout = Timeout });

        (await Fixture.Host.LoadAsync<object>(id)).Should().BeNull("deleting an account deletes its drawings");
        (await Fixture.Host.LoadAsync<object>(user.UserId)).Should().BeNull("the account is deleted");
    }

    /// <summary>
    /// Waits for the page at <paramref name="url"/> to load. On CI (run 47048741810) the footer's link reached
    /// <c>/privacy</c> and its load event never came within a minute, while locally it took a moment, with the service
    /// worker controlling the page or not. So a timeout here says what the page was doing.
    /// </summary>
    private async Task LoadedAsync(IPage page, Regex url)
    {
        try
        {
            await page.WaitForURLAsync(url, new() { Timeout = Timeout });
        }
        catch (TimeoutException timeout)
        {
            var state = page.EvaluateAsync<string>("""
                () => JSON.stringify({
                  url: location.href,
                  readyState: document.readyState,
                  h1: document.querySelector('h1')?.textContent ?? null,
                  controlled: !!navigator.serviceWorker?.controller,
                  unfinished: performance.getEntriesByType('resource').filter((e) => e.responseEnd === 0).map((e) => e.name),
                })
                """);
            var seen = await Task.WhenAny(state, Task.Delay(5_000)) == state ? await state : "(the page did not answer)";
            throw new TimeoutException(
                $"{url} did not load. Playwright's URL: {page.Url}. The page: {seen}.\nThe host's log:\n{Fixture.Host.RecentLog(40)}",
                timeout);
        }
    }

    /// <summary>
    /// <c>line.dxf</c> with <paramref name="count"/> more lines in model space, each with a handle of its own: a file
    /// whose import takes long enough to cancel (about 120 bytes a line).
    /// </summary>
    private static FilePayload ManyLinesFile(int count)
    {
        var text = Encoding.Latin1.GetString(MercatorTestHost.LineDrawing());
        var newline = text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        const int firstHandle = 0x1000;

        // The ENTITIES section ends with "  0 / ENDSEC"; the new lines go just before it.
        var entities = text.IndexOf($"{newline}ENTITIES{newline}", StringComparison.Ordinal);
        var end = text.IndexOf($"{newline}  0{newline}ENDSEC", entities, StringComparison.Ordinal) + newline.Length;
        var lines = new StringBuilder(count * 130);
        for (var i = 0; i < count; i++)
        {
            var x = (152_000 + i % 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            var y = (168_100 + i / 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            var x2 = (152_003 + i % 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            var y2 = (168_103 + i / 1000 * 5.0).ToString("0.0", CultureInfo.InvariantCulture);
            lines.Append(string.Join(newline,
                "  0", "LINE", "  5", (firstHandle + i).ToString("X", CultureInfo.InvariantCulture), "330", "17",
                "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbLine",
                " 10", x, " 20", y, " 30", "0.0", " 11", x2, " 21", y2, " 31", "0.0")).Append(newline);
        }
        text = text.Insert(end, lines.ToString());

        // The handle seed stays past every handle in the file.
        var seed = (firstHandle + count).ToString("X", CultureInfo.InvariantCulture);
        text = Regex.Replace(text, @"(\$HANDSEED\r?\n  5\r?\n)[0-9A-Fa-f]+", $"${{1}}{seed}");

        return new FilePayload
        {
            Name = "many-lines.dxf",
            MimeType = "application/dxf",
            Buffer = Encoding.Latin1.GetBytes(text),
        };
    }
}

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
///   <item>the drawing caches and the copied shapes are emptied when the account signs out;</item>
///   <item>the legal pages are the server's, linked from the footer;</item>
///   <item>deleting an account deletes its drawings.</item>
/// </list>
/// These were the plan's open browser checks. Each absence is a point load of the document, after a control that it
/// existed: an index query would pass whether or not it was deleted.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorAccountTests : MercatorBrowserTest
{
    /// <summary>
    /// How many files the viewer's cache holds (<c>mercator-view</c> in the origin's private file system). A sign-out
    /// removes the directory while this may be counting it: the count then throws <c>NotFoundError</c>, which means no
    /// files, since a throwing count fails the test rather than being asked again (CI run 47114020299).
    /// </summary>
    private const string CachedFiles = """
        async () => {
          const root = await navigator.storage.getDirectory();
          try {
            const directory = await root.getDirectoryHandle('mercator-view');
            let count = 0;
            for await (const _ of directory.keys()) count++;
            return count;
          } catch (error) {
            if (error instanceof DOMException && error.name === 'NotFoundError') return 0;
            throw error;
          }
        }
        """;

    /// <summary>How many records the shape clipboard holds (<c>clipboard-store.ts</c>): the copied shapes and their metadata.</summary>
    private const string ClipboardRecords = """
        () => new Promise((resolve, reject) => {
          const opened = indexedDB.open('mercator-clipboard', 1);
          opened.onupgradeneeded = () => opened.result.createObjectStore('clip');
          opened.onerror = () => reject(opened.error);
          opened.onsuccess = () => {
            const database = opened.result;
            const count = database.transaction('clip', 'readonly').objectStore('clip').count();
            count.onsuccess = () => { database.close(); resolve(count.result); };
            count.onerror = () => { database.close(); reject(count.error); };
          };
        })
        """;

    /// <summary>Whose the caches are: a hash of the user name, or of "anonymous" (<c>drawing-cache-scope.ts</c>).</summary>
    private const string CacheOwner = "() => localStorage.getItem('mercator-cache-owner')";

    public MercatorAccountTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>
    /// Asks the async <paramref name="predicate"/> again until it is true. Not <c>WaitForFunctionAsync</c>: Playwright
    /// takes an async predicate's Promise for a truthy answer and settles on its first evaluation, true or false, so it
    /// never asks twice (its injected <c>next()</c>: <c>if (success) fulfill(success)</c>, Playwright 1.64.1). On PR #744
    /// the wait for the sign-out returned before the sign-out had happened. <c>EvaluateAsync</c> awaits the Promise.
    /// </summary>
    private async Task WaitUntilAsync(IPage page, string predicate, object? arg, string what)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        while (!await page.EvaluateAsync<bool>(predicate, arg))
        {
            if (DateTime.UtcNow > deadline) throw new Xunit.Sdk.XunitException($"Timed out waiting for {what}.");
            await Task.Delay(100);
        }
    }

    [Fact]
    public async Task An_upload_cancelled_mid_import_leaves_no_drawing()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "cancel");
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, ManyLinesFile(200_000));
        var id = $"Drawings/{await CreatedDrawingAsync(page, "many-lines")}";
        (await Fixture.Host.LoadAsync<object>(id)).Should().NotBeNull("the upload made the drawing it imports into");

        // Cancel while the import runs: the file's row in the file manager's upload panel (D16 of the folders PRD).
        var running = page.Locator("bs-file-manager .upload-item[data-status='uploading'] [data-fm-upload-cancel]");
        await Pw.Expect(running).ToBeVisibleAsync(new() { Timeout = Timeout });
        await running.ClickAsync();
        await Pw.Expect(page.Locator("bs-file-manager .upload-item[data-status='cancelled']")).ToBeVisibleAsync(new() { Timeout = Timeout });

        // The import stops, and its drawing goes again.
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        while (await Fixture.Host.LoadAsync<object>(id) is not null)
        {
            if (DateTime.UtcNow > deadline) throw new Xunit.Sdk.XunitException("A cancelled upload kept the drawing it made.");
            await Task.Delay(100);
        }
        page.Url.Should().NotContain("/d/", "a cancel ends the upload quietly");
    }

    [Fact]
    public async Task The_drawing_caches_are_emptied_when_the_account_signs_out()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "cache");
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
        await page.WaitForURLAsync(new Regex("/d/"), new() { Timeout = Timeout });
        await WaitForViewerAsync(page);

        // The control: opening the drawing kept its cells in the viewer's cache, recorded as this account's.
        await WaitUntilAsync(page, $"async () => (await ({CachedFiles})()) > 0", null, "the viewer's cache to hold the drawing's cells");
        var owner = await page.EvaluateAsync<string?>(CacheOwner);
        owner.Should().NotBeNull("the cache records whose it is");

        // The second control: copied shapes are kept for a paste in another drawing.
        await CommandAsync(page, "selectAll");
        await CommandAsync(page, "clipboardCopy");
        await WaitUntilAsync(page, $"async () => (await ({ClipboardRecords})()) > 0", null, "the copied shapes to be kept");

        // Away from the drawing, so its viewer lets go of the cache; the shell's auth bar signs out.
        await page.GotoAsync("/home");
        await page.Locator(".spark-auth-bar-logout").ClickAsync();

        // The scope empties the caches and only then records the new owner (spark-account-scope.ts: a clear that failed
        // leaves the owner as it was, so it runs again), so the test waits for both (CI run 47115738906 read the owner
        // in between).
        await WaitUntilAsync(
            page,
            $"async (owner) => (await ({CachedFiles})()) === 0 && (await ({ClipboardRecords})()) === 0 && ({CacheOwner})() !== owner",
            owner,
            "the caches to be emptied and given to nobody signed in");
        (await page.EvaluateAsync<string?>(CacheOwner)).Should().NotBe(owner, "the caches now belong to nobody signed in");
    }

    [Fact]
    public async Task The_legal_pages_are_the_servers_and_the_footer_links_them()
    {
        var page = await NewPageAsync(Devices["desktop"]);
        await page.GotoAsync("/home");
        var links = page.Locator("[data-legal-links] a");
        await Pw.Expect(links).ToHaveCountAsync(4, new() { Timeout = Timeout });
        (await links.EvaluateAllAsync<string[]>("links => links.map((a) => a.getAttribute('href'))"))
            .Should().Equal("/privacy", "/terms", "/about", "/licenses");

        await links.First.ClickAsync();
        // Polled, not WaitForURLAsync: twice on CI (runs 47048741810 and 49092295107) Playwright waited a minute for this
        // page's load event. The second time the page was asked, and it was complete, with its heading there.
        await Pw.Expect(page).ToHaveURLAsync(new Regex("/privacy$"), new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("h1")).ToHaveTextAsync("Privacy policy", new() { Timeout = Timeout });
        // The server's page, not the app's: it runs no script.
        (await page.Locator("script").CountAsync()).Should().Be(0);

        foreach (var (path, title) in new[] { ("/terms", "Terms of use"), ("/about", "About Mercator"), ("/licenses", "Open-source licences") })
        {
            var response = await page.GotoAsync(path);
            response!.Status.Should().Be(200);
            await Pw.Expect(page.Locator("h1")).ToHaveTextAsync(title);
            (await page.Locator("script").CountAsync()).Should().Be(0);
        }

        // The licences page, the last one visited, credits NGI's grid (D20, §5.25, §5.54).
        await Pw.Expect(page.Locator("a[href='https://creativecommons.org/licenses/by/4.0/']").First).ToBeVisibleAsync();
    }

    [Fact]
    public async Task Deleting_the_account_deletes_its_drawings()
    {
        var user = await SignInNewUserAsync(Devices["desktop"], "leaver");
        var page = user.Page;
        await page.GotoAsync("/query/my-drawings");
        await UploadAsync(page, LineFile());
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
    /// The key of the caller's drawing named <paramref name="name"/>, from the API's list, once the upload has made it.
    /// <list type="bullet">
    /// <item>A route on the page does not see the upload's POST once the service worker controls the page: the worker makes
    /// the request itself (a fast local run, 2026-12-08; CI's slower runs had no worker yet).</item>
    /// <item>DevTools once kept no body for that response (CI run 47439462289, "No data found for resource with given
    /// identifier").</item>
    /// </list>
    /// The list is read again until the drawing is in it, from C#: a wait for an async predicate settles on its first answer.
    /// </summary>
    private static async Task<string> CreatedDrawingAsync(IPage page, string name)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(Timeout);
        while (true)
        {
            var key = await page.EvaluateAsync<string?>(
                """
                async (name) => {
                  const response = await fetch('/api/mercator/drawings');
                  if (!response.ok) return null;
                  return (await response.json()).drawings.find((drawing) => drawing.name === name)?.key ?? null;
                }
                """,
                name);
            if (key is not null) return key;
            if (DateTime.UtcNow > deadline) throw new TimeoutException($"The upload made no drawing named {name}.");
            await Task.Delay(100);
        }
    }
}

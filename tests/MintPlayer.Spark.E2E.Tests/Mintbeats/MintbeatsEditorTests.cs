using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mintbeats;

/// <summary>
/// Mintbeats's editor in a browser (<c>docs/mintbeats_PRD.md</c> §8, M9): notes are written, played and saved; a tune comes in as
/// ABC, and a visitor plays it from its link. The host has no instrument bank, so nothing is heard: the tests read which notes
/// the engine plays (<c>mintbeatsPlayed</c>, see <c>PlayerService</c>).
/// </summary>
[Collection(MintbeatsE2ECollection.Name)]
public sealed class MintbeatsEditorTests(MintbeatsE2ECollectionFixture fixture) : IAsyncLifetime
{
    private const int Timeout = 30_000;

    private const string KeysPlayed = "() => globalThis.mintbeatsPlayed.filter((n) => n.on).map((n) => n.key)";

    private readonly List<IBrowserContext> _contexts = [];

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        foreach (var context in _contexts) await context.CloseAsync();
    }

    [Fact]
    public async Task Notes_are_written_played_and_still_there_after_a_reload()
    {
        var page = await SignedInPageAsync("writer");
        await NewSongAsync(page, "Three notes");

        await page.Locator(".staff").FocusAsync();
        foreach (var key in new[] { "c", "d", "e" }) await page.Keyboard.PressAsync(key);
        await page.Keyboard.PressAsync("ArrowLeft");
        await Pw.Expect(page.Locator("[data-spoken]")).ToContainTextAsync("E 5, quarter note, bar 1, beat 3");
        await SavedAsync(page);

        await page.ReloadAsync();
        await page.Locator("[data-save]").WaitForAsync(new() { Timeout = Timeout });
        await page.Locator("[data-play]").ClickAsync();

        (await PlayedAsync(page, 3)).Should().Equal(72, 74, 76);
    }

    [Fact]
    public async Task A_tune_comes_in_as_abc_and_a_visitor_plays_it_from_its_link()
    {
        var page = await SignedInPageAsync("importer");
        await NewSongAsync(page, "Two voices");

        await page.Locator("[data-open-import]").ClickAsync();
        // Made up for this test.
        await page.Locator("[data-import-abc]").FillAsync(
            "X:1\nT:Made up\nM:4/4\nL:1/4\nQ:1/4=240\nK:D\nV:1 name=\"Violin\"\n%%MIDI program 40\nD F A d|\nV:2 clef=bass name=\"Cello\"\n%%MIDI program 42\nD,2 A,,2|\n");
        await page.Locator("[data-import-read]").ClickAsync();
        var start = page.Locator("[data-import-start]");
        await start.WaitForAsync(new() { Timeout = Timeout });
        // Not without saying where it comes from.
        await Pw.Expect(start).ToBeDisabledAsync();
        await page.Locator("select").Filter(new() { HasText = "I wrote it myself." }).SelectOptionAsync(new SelectOptionValue { Label = "I wrote it myself." });
        await start.ClickAsync();

        await Pw.Expect(page.Locator("[data-track-name]").Last).ToHaveValueAsync("Cello", new() { Timeout = Timeout });
        await SavedAsync(page);

        // The details are a page of their own, with an address of their own (the type's route is the editor).
        await page.Locator("[data-song-details]").ClickAsync();
        await page.Locator("button[data-action=ShareLink]:visible").ClickAsync();
        await Pw.Expect(page).ToHaveURLAsync(new Regex("/po/song/"));
        var secret = page.Locator("input.spark-secret-value");
        await Pw.Expect(secret).ToHaveValueAsync(new Regex("/play/"));
        var link = await secret.InputValueAsync();

        var visitor = await NewPageAsync();
        await visitor.GotoAsync(link);
        await visitor.Locator("[data-play-start]").ClickAsync(new() { Timeout = Timeout });

        var played = await PlayedAsync(visitor, 6);
        played.Order().Should().Equal(45, 50, 62, 66, 69, 74);
    }

    private async Task<IPage> NewPageAsync()
    {
        var context = await fixture.Browser.NewContextAsync(new()
        {
            BaseURL = fixture.Host.AppUrl,
            IgnoreHTTPSErrors = true,
            Locale = "en-US",
            ViewportSize = new() { Width = 1400, Height = 900 },
        });
        _contexts.Add(context);
        await context.AddInitScriptAsync("globalThis.mintbeatsPlayed = [];");
        return await context.NewPageAsync();
    }

    private async Task<IPage> SignedInPageAsync(string name)
    {
        var email = $"{name}-{Guid.NewGuid():N}@e2e.local";
        var password = $"Aa1!{Guid.NewGuid():N}";
        await fixture.Host.SeedUserAsync(email, password, groupName: null);
        var page = await NewPageAsync();
        await BrowserSignIn.SignInAsync(page, fixture.Host.AppUrl, email, password);
        return page;
    }

    /// <summary>A new song through its form; the editor opens it with a first track.</summary>
    private static async Task NewSongAsync(IPage page, string title)
    {
        await page.GotoAsync("/po/song/new");
        await page.Locator("#Title").FillAsync(title, new() { Timeout = Timeout });
        await page.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true }).ClickAsync();
        await Pw.Expect(page.Locator("[data-track-name]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);
    }

    private static Task SavedAsync(IPage page)
        => Pw.Expect(page.Locator("[data-save]")).ToHaveAttributeAsync("data-save", "saved", new() { Timeout = Timeout });

    /// <summary>The keys that were played, once there are as many as asked.</summary>
    private static async Task<int[]> PlayedAsync(IPage page, int count)
    {
        await page.WaitForFunctionAsync("(count) => globalThis.mintbeatsPlayed.filter((n) => n.on).length >= count", count, new() { Timeout = Timeout });
        return await page.EvaluateAsync<int[]>(KeysPlayed);
    }
}

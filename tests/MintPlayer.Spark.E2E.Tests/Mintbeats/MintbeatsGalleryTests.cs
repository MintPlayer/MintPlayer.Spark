using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mintbeats;

/// <summary>
/// Mintbeats's gallery in a browser (<c>docs/mintbeats_PRD.md</c> §8.1): a song is published through its form, a visitor finds and
/// reports it, a moderator removes it, and its author reads why and objects.
/// </summary>
[Collection(MintbeatsE2ECollection.Name)]
public sealed class MintbeatsGalleryTests(MintbeatsE2ECollectionFixture fixture) : IAsyncLifetime
{
    private const int Timeout = 30_000;

    private readonly List<IBrowserContext> _contexts = [];

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        foreach (var context in _contexts) await context.CloseAsync();
    }

    [Fact]
    public async Task A_song_is_published_found_reported_removed_and_its_author_objects()
    {
        var title = "Gallery " + Guid.NewGuid().ToString("N")[..8];
        var author = await SignedInPageAsync("author", group: null);
        await author.GotoAsync("/po/song/new");
        await author.Locator("#Title").FillAsync(title, new() { Timeout = Timeout });
        await author.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true }).ClickAsync();
        await Pw.Expect(author.Locator("[data-track-name]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await author.Locator(".staff").FocusAsync();
        await author.Keyboard.PressAsync("c");
        await Pw.Expect(author.Locator("[data-save]")).ToHaveAttributeAsync("data-save", "saved", new() { Timeout = Timeout });

        // Published through the form that Spark makes of SongPublish.
        await author.Locator("[data-publish]").ClickAsync();
        await author.Locator("#AuthorName").FillAsync("A. Uthor", new() { Timeout = Timeout });
        await author.Locator("select").Filter(new() { HasText = "Folk and traditional" }).SelectOptionAsync(new SelectOptionValue { Label = "Folk and traditional" });
        await author.Locator("select").Filter(new() { HasText = "I wrote it myself" }).Last.SelectOptionAsync(new SelectOptionValue { Label = "I wrote it myself" });
        await author.Locator("spark-po-form input[type=checkbox]").Last.CheckAsync(new() { Force = true });
        await author.GetByRole(AriaRole.Button, new() { Name = "Publish", Exact = true }).Last.ClickAsync();
        await Pw.Expect(author).ToHaveURLAsync(new Regex("/gallery/"), new() { Timeout = Timeout });

        // A visitor finds it, and reports it without an account.
        var visitor = await NewPageAsync();
        await visitor.GotoAsync("/gallery");
        await visitor.Locator("[data-gallery-search]").FillAsync(title, new() { Timeout = Timeout });
        await visitor.Locator("[data-gallery-search]").PressAsync("Enter");
        await visitor.Locator("[data-gallery-song]").Filter(new() { HasText = title }).ClickAsync(new() { Timeout = Timeout });
        await visitor.Locator("[data-play-start]").WaitForAsync(new() { Timeout = Timeout });
        await visitor.Locator("[data-report]").ClickAsync();
        await visitor.Locator("#spark-report-explanation").FillAsync("I wrote this melody.", new() { Timeout = Timeout });
        await visitor.Locator("#spark-report-email").FillAsync($"{Guid.NewGuid():N}@e2e.local");
        await visitor.Locator(".spark-report-good-faith input").CheckAsync(new() { Force = true });
        await visitor.Locator(".spark-report-send").ClickAsync();
        await visitor.Locator(".spark-report-thanks").WaitForAsync(new() { Timeout = Timeout });

        // A moderator sees the report on the song's page, and removes the song.
        var moderator = await SignedInPageAsync("moderator", group: "Moderators");
        await moderator.GotoAsync(visitor.Url);
        await moderator.Locator(".spark-open-notices").WaitForAsync(new() { Timeout = Timeout });
        await moderator.Locator(".spark-remove").ClickAsync();
        await moderator.Locator("#spark-remove-reason").FillAsync("This melody is somebody else's.");
        await moderator.Locator(".spark-remove-confirm").ClickAsync();
        await moderator.Locator(".spark-moderation-removed").WaitForAsync(new() { Timeout = Timeout });

        await visitor.ReloadAsync();
        await visitor.Locator("[data-publication-missing]").WaitForAsync(new() { Timeout = Timeout });

        // Its author reads why, and objects.
        await author.ReloadAsync();
        await Pw.Expect(author.Locator("spark-removal-notice")).ToContainTextAsync("This melody is somebody else's.", new() { Timeout = Timeout });
        await author.Locator("#spark-appeal-text").FillAsync("It is a scale.");
        await author.Locator(".spark-send-appeal").ClickAsync();
        await author.Locator(".spark-appeal-pending").WaitForAsync(new() { Timeout = Timeout });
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
        return await context.NewPageAsync();
    }

    private async Task<IPage> SignedInPageAsync(string name, string? group)
    {
        var email = $"{name}-{Guid.NewGuid():N}@e2e.local";
        var password = $"Aa1!{Guid.NewGuid():N}";
        await fixture.Host.SeedUserAsync(email, password, groupName: group);
        var page = await NewPageAsync();
        await BrowserSignIn.SignInAsync(page, fixture.Host.AppUrl, email, password);
        return page;
    }
}

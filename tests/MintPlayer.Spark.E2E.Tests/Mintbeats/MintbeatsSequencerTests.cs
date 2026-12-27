using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mintbeats;

/// <summary>
/// The sequencer in a browser (<c>docs/mintbeats_PRD.md</c> §8.2): notes written on the staff are the bars of the piano roll and
/// the clip of the arrangement, and a drum pattern repeats. Nothing is heard here either; see <see cref="MintbeatsEditorTests"/>.
/// </summary>
[Collection(MintbeatsE2ECollection.Name)]
public sealed class MintbeatsSequencerTests(MintbeatsE2ECollectionFixture fixture) : IAsyncLifetime
{
    private const int Timeout = 30_000;

    private IBrowserContext? _context;

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        if (_context is not null) await _context.CloseAsync();
    }

    [Fact]
    public async Task The_same_notes_are_edited_on_the_staff_in_the_roll_and_in_the_arrangement()
    {
        var page = await NewSongAsync("Three views");
        await page.Locator(".staff").FocusAsync();
        foreach (var key in new[] { "c", "d" }) await page.Keyboard.PressAsync(key);

        await page.Locator("[data-view=roll]").ClickAsync();
        var notes = page.Locator("[data-roll] [data-note]");
        await Pw.Expect(notes).ToHaveCountAsync(2, new() { Timeout = Timeout });
        await page.Locator("[data-roll]").FocusAsync();
        await page.Keyboard.PressAsync("Control+a");
        await page.Keyboard.PressAsync("ArrowUp");
        await Pw.Expect(page.Locator("[data-roll] [data-midi='73']")).ToHaveCountAsync(1);
        await Pw.Expect(page.Locator("[data-roll] [data-midi='75']")).ToHaveCountAsync(1);

        await page.Locator("[data-view=arrange]").ClickAsync();
        await page.Locator("[data-clip]").ClickAsync();
        await page.Locator("[data-clip-repeat]").ClickAsync();
        await Pw.Expect(page.Locator("[data-clip][data-uses='2']")).ToHaveCountAsync(2);
        await SavedAsync(page);

        await page.ReloadAsync();
        await page.Locator("[data-save]").WaitForAsync(new() { Timeout = Timeout });
        await page.Locator("[data-play]").ClickAsync();
        (await PlayedAsync(page, 4)).Should().Equal(73, 75, 73, 75);
    }

    [Fact]
    public async Task A_drum_pattern_is_made_of_steps_and_repeats_in_linked_bars()
    {
        var page = await NewSongAsync("A beat");
        await page.Locator("[data-track-add]").ClickAsync();
        await page.Locator("[data-instrument-choice] select").SelectOptionAsync("drums:0");
        await page.Locator("[data-instrument-ok]").ClickAsync();
        await Pw.Expect(page.Locator("[data-track-name]")).ToHaveCountAsync(2, new() { Timeout = Timeout });

        await page.Locator("[data-view=steps]").ClickAsync();
        await page.Locator("[data-cell='36:0']").ClickAsync();
        await page.Locator("[data-cell='38:4']").ClickAsync();
        await page.Locator("[data-repeat-bar]").ClickAsync();
        await Pw.Expect(page.Locator("[data-linked]")).ToContainTextAsync("4");

        await page.Locator("[data-bar-on]").ClickAsync();
        await page.Locator("[data-cell='42:8']").ClickAsync();
        await page.Locator("[data-bar-back]").ClickAsync();
        await Pw.Expect(page.Locator("[data-cell='42:8']")).ToHaveAttributeAsync("aria-pressed", "true");

        await page.Locator("[data-play]").ClickAsync();
        (await PlayedAsync(page, 6)).Take(6).Should().Equal(36, 38, 42, 36, 38, 42);
    }

    private async Task<IPage> NewSongAsync(string title)
    {
        _context = await fixture.Browser.NewContextAsync(new()
        {
            BaseURL = fixture.Host.AppUrl,
            IgnoreHTTPSErrors = true,
            Locale = "en-US",
            ViewportSize = new() { Width = 1400, Height = 900 },
        });
        await _context.AddInitScriptAsync("globalThis.mintbeatsPlayed = [];");
        var page = await _context.NewPageAsync();
        var email = $"sequencer-{Guid.NewGuid():N}@e2e.local";
        var password = $"Aa1!{Guid.NewGuid():N}";
        await fixture.Host.SeedUserAsync(email, password, groupName: null);
        await BrowserSignIn.SignInAsync(page, fixture.Host.AppUrl, email, password);

        await page.GotoAsync("/po/song/new");
        await page.Locator("#Title").FillAsync(title, new() { Timeout = Timeout });
        await page.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true }).ClickAsync();
        await Pw.Expect(page.Locator("[data-track-name]")).ToHaveCountAsync(1, new() { Timeout = Timeout });
        await SavedAsync(page);
        return page;
    }

    private static Task SavedAsync(IPage page)
        => Pw.Expect(page.Locator("[data-save]")).ToHaveAttributeAsync("data-save", "saved", new() { Timeout = Timeout });

    /// <summary>The keys that were played, once there are as many as asked.</summary>
    private static async Task<int[]> PlayedAsync(IPage page, int count)
    {
        await page.WaitForFunctionAsync("(count) => globalThis.mintbeatsPlayed.filter((n) => n.on).length >= count", count, new() { Timeout = Timeout });
        return await page.EvaluateAsync<int[]>("() => globalThis.mintbeatsPlayed.filter((n) => n.on).map((n) => n.key)");
    }
}

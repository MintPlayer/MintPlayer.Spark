using System.Text.RegularExpressions;
using Microsoft.Playwright;
using MintPlayer.Spark.E2E.Tests._Infrastructure;
// Playwright's web-first assertions; `Assertions` alone is MintPlayer.Assertions' namespace here.
using Pw = Microsoft.Playwright.Assertions;

namespace MintPlayer.Spark.E2E.Tests.Mercator;

/// <summary>
/// The keyboard shortcuts page, <c>account/shortcuts</c> (<c>docs/mercator_shortcuts_PRD.md</c> §4.7, M7): opened from the
/// account overview, it resets to a preset, records keys, double-click gestures and aliases, names a clash, and keeps what
/// was saved across a reload.
/// </summary>
[Collection(MercatorE2ECollection.Name)]
public class MercatorShortcutsTests : MercatorBrowserTest
{
    public MercatorShortcutsTests(MercatorE2ECollectionFixture fixture) : base(fixture) { }

    /// <summary>Opens the page the way a user does: from the account overview's link.</summary>
    private static async Task OpenFromOverviewAsync(IPage page)
    {
        await page.GotoAsync("/account");
        await page.Locator("a.spark-account-link[href='/account/shortcuts']").ClickAsync();
        await Pw.Expect(page.Locator("[data-shortcuts-page]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    private static ILocator Row(IPage page, string command) => page.Locator($"[data-shortcut-row='{command}']");

    private static async Task SaveAsync(IPage page)
    {
        await page.Locator("[data-shortcuts-save]").ClickAsync();
        await Pw.Expect(page.Locator("[data-shortcuts-saved]")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    /// <summary>What the server holds of the caller's settings, as the client reads them.</summary>
    private static Task<string> StoredSettingsAsync(IPage page) =>
        page.EvaluateAsync<string>("async () => JSON.stringify(await (await fetch('/api/mercator/settings')).json())");

    [Fact]
    public async Task A_user_resets_to_AutoCAD_and_rebinds_Move_and_the_save_survives_a_reload()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "shortcuts");
        await OpenFromOverviewAsync(page);

        // A new account starts on Pythagoras (D8); Reset to AutoCAD asks first.
        await Pw.Expect(page.Locator("[data-shortcuts-preset]")).ToHaveAttributeAsync("data-preset", "pythagoras", new() { Timeout = Timeout });
        await page.Locator("[data-shortcuts-reset-autocad]").ClickAsync();
        await page.Locator("[data-shortcuts-reset-confirm]").ClickAsync();
        await Pw.Expect(page.Locator("[data-shortcuts-saved]")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-shortcuts-preset]")).ToHaveAttributeAsync("data-preset", "autocad", new() { Timeout = Timeout });

        // Record Mod+Shift+M for Move.
        await Row(page, "move").Locator("[data-shortcut-add-key]").ClickAsync();
        await Pw.Expect(page.Locator("[data-shortcut-recorder]")).ToBeFocusedAsync(new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Control+Shift+M");
        await Pw.Expect(Row(page, "move").Locator("[data-shortcut-key][data-value='Mod+Shift+M']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(Row(page, "move")).ToHaveAttributeAsync("data-changed", "true", new() { Timeout = Timeout });
        await SaveAsync(page);

        var stored = await StoredSettingsAsync(page);
        stored.Should().Contain("\"value\":\"Mod+Shift+M\"");
        stored.Should().Contain("\"command\":\"move\"");

        await page.ReloadAsync();
        await Pw.Expect(Row(page, "move").Locator("[data-shortcut-key][data-value='Mod+Shift+M']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(page.Locator("[data-shortcuts-preset]")).ToHaveAttributeAsync("data-preset", "autocad", new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_key_that_another_command_holds_names_its_owner_and_Cancel_leaves_it()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "clash");
        await OpenFromOverviewAsync(page);

        // Mod+K opens the palette in the base layer, both presets.
        await Row(page, "move").Locator("[data-shortcut-add-key]").ClickAsync();
        await Pw.Expect(page.Locator("[data-shortcut-recorder]")).ToBeFocusedAsync(new() { Timeout = Timeout });
        await page.Keyboard.PressAsync("Control+K");

        var clash = page.Locator("[data-shortcut-clash]");
        await Pw.Expect(clash).ToBeVisibleAsync(new() { Timeout = Timeout });
        await Pw.Expect(clash).ToContainTextAsync("already used by");
        await Pw.Expect(page.Locator("[data-shortcut-replace]")).ToBeVisibleAsync();

        await page.Locator("[data-shortcut-clash-cancel]").ClickAsync();
        await Pw.Expect(clash).ToBeHiddenAsync();
        await Pw.Expect(Row(page, "move").Locator("[data-shortcut-key][data-value='Mod+K']")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task Alt_double_click_is_bound_to_Paste_style_through_the_pad()
    {
        var page = await SignedInPageAsync(Devices["desktop"], "gesture");
        await OpenFromOverviewAsync(page);

        await Row(page, "pasteStyle").Locator("[data-shortcut-add-gesture]").ClickAsync();
        await page.Locator("[data-shortcut-gesture-pad]").DblClickAsync(new() { Modifiers = [KeyboardModifier.Alt] });
        await Pw.Expect(Row(page, "pasteStyle").Locator("[data-shortcut-gesture][data-value='Alt+DoubleClick']")).ToBeVisibleAsync(new() { Timeout = Timeout });
        await SaveAsync(page);

        await page.ReloadAsync();
        await Pw.Expect(Row(page, "pasteStyle").Locator("[data-shortcut-gesture][data-value='Alt+DoubleClick']")).ToBeVisibleAsync(new() { Timeout = Timeout });
    }

    [Fact]
    public async Task A_visitor_is_sent_to_sign_in()
    {
        var page = await NewPageAsync(Devices["desktop"]);
        await page.GotoAsync("/account/shortcuts");
        await page.WaitForURLAsync(new Regex("/login"), new() { Timeout = Timeout });
        page.Url.Should().Contain("returnUrl=");
        page.Url.Should().Contain("shortcuts");
        await Pw.Expect(page.Locator("[data-shortcuts-page]")).ToHaveCountAsync(0);
    }
}

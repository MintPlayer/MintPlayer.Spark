namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// xUnit collection for the Mintbeats tests: one <see cref="MintbeatsTestHost"/> per test session, in parallel with the other
/// apps'.
/// </summary>
[CollectionDefinition(Name)]
public class MintbeatsE2ECollection : ICollectionFixture<MintbeatsE2ECollectionFixture>
{
    public const string Name = "MintbeatsE2E";
}

/// <summary>Owns the Mintbeats host and a headless Chromium.</summary>
public sealed class MintbeatsE2ECollectionFixture : IAsyncLifetime
{
    public MintbeatsTestHost Host { get; } = new();
    public Microsoft.Playwright.IPlaywright Playwright { get; private set; } = null!;
    public Microsoft.Playwright.IBrowser Browser { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        await PlaywrightInstall.EnsureAsync();

        await Host.InitializeAsync();

        Playwright = await Microsoft.Playwright.Playwright.CreateAsync();
        Browser = await Playwright.Chromium.LaunchAsync(new() { Headless = true });
    }

    public async Task DisposeAsync()
    {
        if (Browser is not null) await Browser.CloseAsync();
        Playwright?.Dispose();
        await Host.DisposeAsync();
    }
}

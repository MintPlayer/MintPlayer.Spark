namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// xUnit collection for the Cadenza tests: one <see cref="CadenzaTestHost"/> per test session, in parallel with the other
/// apps'.
/// </summary>
[CollectionDefinition(Name)]
public class CadenzaE2ECollection : ICollectionFixture<CadenzaE2ECollectionFixture>
{
    public const string Name = "CadenzaE2E";
}

/// <summary>Owns the Cadenza host and a headless Chromium.</summary>
public sealed class CadenzaE2ECollectionFixture : IAsyncLifetime
{
    public CadenzaTestHost Host { get; } = new();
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

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// xUnit collection for the Mercator tests: one <see cref="MercatorTestHost"/> per test session, in parallel with the
/// other apps' (separate processes, databases, rate-limit buckets and mail folders).
/// </summary>
[CollectionDefinition(Name)]
public class MercatorE2ECollection : ICollectionFixture<MercatorE2ECollectionFixture>
{
    public const string Name = "MercatorE2E";
}

/// <summary>
/// Owns the Mercator host and a headless Chromium. The viewer draws with WebGL2: headless, Playwright's Chromium does
/// so in software (SwiftShader, which Playwright enables).
/// </summary>
public sealed class MercatorE2ECollectionFixture : IAsyncLifetime
{
    public MercatorTestHost Host { get; } = new();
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
        await BrowserCoverage.WriteReportAsync(MercatorTestHost.RepositoryRoot, MercatorTestHost.BundleDirectory, "mercator");
    }
}

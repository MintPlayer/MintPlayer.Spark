namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// xUnit collection for the SqlDemo tests: one <see cref="SqlDemoTestHost"/> per test session, in parallel with the
/// other apps' (separate processes, databases, rate-limit buckets and mail folders).
/// </summary>
[CollectionDefinition(Name)]
public class SqlDemoE2ECollection : ICollectionFixture<SqlDemoE2ECollectionFixture>
{
    public const string Name = "SqlDemoE2E";
}

/// <summary>
/// Owns the SqlDemo host, the Readings host that copies SqlDemo's authors (#756 M2b, PRD D11), the replication registry
/// the two share, and a headless Chromium.
/// </summary>
public sealed class SqlDemoE2ECollectionFixture : IAsyncLifetime
{
    private PostgreSqlAppDatabase? modules;

    public SqlDemoTestHost Host { get; } = new();
    public ReadingsTestHost Readings { get; } = new();
    public Microsoft.Playwright.IPlaywright Playwright { get; private set; } = null!;
    public Microsoft.Playwright.IBrowser Browser { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        await PlaywrightInstall.EnsureAsync();

        // Created empty: each module applies the framework schema it needs from the registry at its first start.
        modules = await PostgreSqlAppDatabase.CreateAsync($"spark_modules_e2e_{Guid.NewGuid().ToString("N")[..8]}");
        Host.ModulesConnectionString = modules.ConnectionString;
        Readings.ModulesConnectionString = modules.ConnectionString;

        // Side by side: the builds take turns (SparkAppTestHost's build gate), the boots overlap.
        await Task.WhenAll(Host.InitializeAsync(), Readings.InitializeAsync());

        Playwright = await Microsoft.Playwright.Playwright.CreateAsync();
        Browser = await Playwright.Chromium.LaunchAsync(new() { Headless = true });
    }

    public async Task DisposeAsync()
    {
        if (Browser is not null) await Browser.CloseAsync();
        Playwright?.Dispose();
        await Task.WhenAll(Host.DisposeAsync(), Readings.DisposeAsync());
        if (modules is not null)
            await modules.DisposeAsync();
    }
}

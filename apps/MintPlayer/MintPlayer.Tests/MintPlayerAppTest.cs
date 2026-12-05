using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace MintPlayer.Tests;

/// <summary>
/// A test on MintPlayer's real <c>Program</c>, booted on the test's own database: the store <c>SPARK_TEST_DATABASE</c>
/// names (#756 M5, PRD D1 rule 4). The app boots on first use, with its own model, stored types and views, and is
/// disposed before the database.
/// </summary>
public abstract class MintPlayerAppTest : SparkTestDriver
{
    public const string Directory = "MintPlayer/MintPlayer";

    private SparkAppRouteHost<MintPlayerContext>? app;

    protected SparkAppRouteHost<MintPlayerContext> App
        => app ??= SparkAppRouteHost<MintPlayerContext>.Start(Directory, Database, Settings());

    /// <summary>Outside Development the mail manager refuses to start without a transport: mail goes to .eml files.</summary>
    private static Dictionary<string, string?> Settings() => new()
    {
        ["Spark:Mail:PickupFolder"] = Path.Combine(Path.GetTempPath(), $"mintplayer-tests-mail-{Environment.ProcessId}"),
    };

    /// <summary>A session of the app's store, for seeding and reading back past the app's actions.</summary>
    protected ISparkSession OpenSession() => App.Services.GetRequiredService<ISparkStore>().OpenSession();

    /// <summary>Waits until the app's views have caught up with every write.</summary>
    protected Task WaitForViewsAsync() => Database.WaitForConsistencyAsync(App.Services);

    public override async Task DisposeAsync()
    {
        if (app is not null)
            await app.DisposeAsync();
        await base.DisposeAsync();
    }
}

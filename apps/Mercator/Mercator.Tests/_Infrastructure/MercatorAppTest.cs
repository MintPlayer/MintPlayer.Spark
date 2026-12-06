using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace Mercator.Tests;

/// <summary>
/// A test on Mercator's real <c>Program</c>, booted on the test's own database: the store <c>SPARK_TEST_DATABASE</c>
/// names (#756 M7, PRD D1 rule 4). The app boots on first use, with its model, stored types, views and Files' store, and
/// is disposed before the database. A test builds its own container for the service it drives, with a fake user, and
/// takes the store, a session and Files' store from the app (<see cref="AddAppStore"/>).
/// </summary>
/// <remarks>Each test class carries <c>SparkDatabase=Any</c> itself, so CI's other stores run it.</remarks>
public abstract class MercatorAppTest : SparkTestDriver
{
    public const string Directory = "Mercator/Mercator";

    private readonly string filesRoot = Path.Combine(Path.GetTempPath(), "mercator-tests-files-" + Guid.NewGuid().ToString("N"));
    private SparkAppRouteHost<MercatorContext>? app;

    protected SparkAppRouteHost<MercatorContext> App
        => app ??= SparkAppRouteHost<MercatorContext>.Start(Directory, Database, Settings(Database, filesRoot));

    /// <summary>
    /// What Mercator's <c>Program</c> needs outside Development. A store without attachments keeps the content's files in
    /// a folder (<c>Mercator:Files:Root</c>); RavenDB keeps them as attachments, as in production.
    /// </summary>
    public static Dictionary<string, string?> Settings(ISparkTestDatabase database, string filesRoot) => new()
    {
        ["Mercator:Files:Root"] = database.ProviderName == SparkStoreProviders.RavenDb ? null : filesRoot,
        ["Spark:Auth:PublicBaseUrl"] = "http://localhost",
        ["Spark:Mail:PickupFolder"] = Path.Combine(Path.GetTempPath(), $"mercator-tests-mail-{Environment.ProcessId}"),
        ["Spark:Auth:Providers:MicrosoftAccount:ClientId"] = "mercator-test",
        ["Spark:Auth:Providers:MicrosoftAccount:ClientSecret"] = "mercator-test",
        ["Spark:Auth:Providers:GitHub:ClientId"] = "mercator-test",
        ["Spark:Auth:Providers:GitHub:ClientSecret"] = "mercator-test",
        ["Spark:Auth:Providers:Google:ClientId"] = "mercator-test",
        ["Spark:Auth:Providers:Google:ClientSecret"] = "mercator-test",
    };

    /// <summary>The app's store: for seeding, and for reading back past the services a test drives.</summary>
    protected ISparkStore Store => App.Services.GetRequiredService<ISparkStore>();

    /// <summary>Files' store, where a cell's records, a raster's images and a report's parts are.</summary>
    protected IFileStore Files => App.Services.GetRequiredService<IFileStore>();

    /// <summary>Registers the app's store, a session per scope, and Files' store, for a test's own container.</summary>
    protected void AddAppStore(IServiceCollection services)
    {
        services.AddSingleton(Store);
        services.AddScoped(_ => Store.OpenSession());
        services.AddSingleton(Files);
        services.AddSingleton(App.Services.GetRequiredService<ISparkEntityFiles>());
    }

    /// <summary>Waits until the app's views (<c>Storage_ByOwner</c>) have caught up with every write.</summary>
    protected Task WaitForViewsAsync() => Database.WaitForConsistencyAsync(App.Services);

    public override async Task DisposeAsync()
    {
        if (app is not null)
            await app.DisposeAsync();
        await base.DisposeAsync();
        if (System.IO.Directory.Exists(filesRoot))
            System.IO.Directory.Delete(filesRoot, recursive: true);
    }
}

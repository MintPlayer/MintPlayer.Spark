using CodeCoverage.Ingestion;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace CodeCoverage.Tests;

/// <summary>
/// A test on CodeCoverage's real <c>Program</c>, booted on the test's own database: the store <c>SPARK_TEST_DATABASE</c>
/// names (#756 M8j, PRD D1 rule 4). The app boots on first use, with its model, stored types, views and Files' store, and
/// is disposed before the database. A test builds its own container for the service it drives and takes the store, a
/// session per scope and the run-data store from the app (<see cref="AddAppStore"/>).
/// </summary>
/// <remarks>
/// Each class carries <c>SparkDatabase=Any</c> itself, so CI's other stores run it. The classes that test RavenDB itself
/// (its migrations, attachments, index definitions and the no-auto-index guard) stay on <see cref="CoverageRavenTest"/>.
/// </remarks>
public abstract class CoverageAppTest : SparkTestDriver
{
    public const string Directory = "CodeCoverage/CodeCoverage";

    private readonly string filesRoot = Path.Combine(Path.GetTempPath(), "coverage-tests-files-" + Guid.NewGuid().ToString("N"));
    private SparkAppRouteHost<CoverageSparkContext>? app;

    protected SparkAppRouteHost<CoverageSparkContext> App
        => app ??= SparkAppRouteHost<CoverageSparkContext>.Start(Directory, Database, Settings(Database, filesRoot));

    /// <summary>
    /// What CodeCoverage's <c>Program</c> needs outside Development. A store without attachments keeps Files' objects in a
    /// folder (<c>Coverage:Files:Root</c>); RavenDB keeps them as attachments, as in production.
    /// </summary>
    public static Dictionary<string, string?> Settings(ISparkTestDatabase database, string filesRoot) => new()
    {
        ["Coverage:BaseUrl"] = "http://localhost",
        ["Coverage:Files:Root"] = database.ProviderName == SparkStoreProviders.RavenDb ? null : filesRoot,
        ["Spark:Files:AllowUnscannedFiles"] = "true",
        [$"GitHub:{SparkAppRouteHost<CoverageSparkContext>.EnvironmentName}:ClientId"] = "coverage-test-client-id",
        [$"GitHub:{SparkAppRouteHost<CoverageSparkContext>.EnvironmentName}:ClientSecret"] = "coverage-test-client-secret",
    };

    /// <summary>The app's store: for seeding, and for reading back past the services a test drives.</summary>
    protected ISparkStore Store => App.Services.GetRequiredService<ISparkStore>();

    /// <summary>The app's run-data store: reports, file lists and avatars.</summary>
    protected IRunDataFiles RunData => App.Services.GetRequiredService<IRunDataFiles>();

    /// <summary>Registers the app's store, a session per scope, Files' store and the run-data store, for a test's own container.</summary>
    protected void AddAppStore(IServiceCollection services)
    {
        services.AddSingleton(Store);
        services.AddScoped(_ => Store.OpenSession());
        services.AddSingleton(App.Services.GetRequiredService<IFileStore>());
        services.AddSingleton(App.Services.GetRequiredService<ISparkEntityFiles>());
        services.AddSingleton(RunData);
    }

    /// <summary>Waits until the app's views have caught up with every write.</summary>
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

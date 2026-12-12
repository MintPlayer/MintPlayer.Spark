using CodeCoverage.Ingestion;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.FileSystem;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace CodeCoverage.Tests;

/// <summary>
/// A test on CodeCoverage's store, readied with the app's model, context and views on the test's own database (#777 M6):
/// the app is not booted. Files' store is added as <c>Program</c> adds it, because the run data (reports, file lists,
/// avatars) is kept there. A test seeds and reads back through <see cref="SparkTestDriverBase{TContext}.OpenSession"/>,
/// and builds its own container for the service it drives with <see cref="AddAppStore"/> or <see cref="AddAppSession"/>.
/// </summary>
/// <remarks>
/// The classes that test RavenDB itself (its migrations, attachments, index definitions and the no-auto-index guard) stay
/// on <see cref="CoverageRavenTest"/> (<c>docs/store_neutral_test_driver_S6.md</c>).
/// </remarks>
public abstract class CoverageTest : SparkTestDriver<CoverageSparkContext>
{
    public const string Directory = "CodeCoverage/CodeCoverage";

    private readonly string filesRoot = Path.Combine(Path.GetTempPath(), "coverage-tests-files-" + Guid.NewGuid().ToString("N"));
    private IRunDataFiles? runData;

    /// <summary>
    /// What CodeCoverage's <c>Program</c> needs outside Development, for a test that boots it. A store without attachments
    /// keeps Files' objects in a folder (<c>Coverage:Files:Root</c>); RavenDB keeps them as attachments, as in production.
    /// </summary>
    public static Dictionary<string, string?> Settings(ISparkTestDatabase database, string filesRoot) => new()
    {
        ["Coverage:BaseUrl"] = "http://localhost",
        ["Coverage:Files:Root"] = database.ProviderName == SparkStoreProviders.RavenDb ? null : filesRoot,
        ["Spark:Files:AllowUnscannedFiles"] = "true",
        [$"GitHub:{SparkAppRouteHost<CoverageSparkContext>.EnvironmentName}:ClientId"] = "coverage-test-client-id",
        [$"GitHub:{SparkAppRouteHost<CoverageSparkContext>.EnvironmentName}:ClientSecret"] = "coverage-test-client-secret",
    };

    /// <summary>
    /// Files' store as <c>Program</c> sets it: RavenDB's attachments, or a folder of this test's own. And the messages'
    /// tables, which <c>Program</c>'s <c>AddMessaging()</c> declares: the app's services read and write messages (a
    /// rate-limit note, a queued run) beside their own documents, and no host runs the bus here.
    /// </summary>
    protected override void ConfigureSpark(ISparkBuilder spark)
    {
        spark.AddFiles(files =>
        {
            if (Database.ProviderName != SparkStoreProviders.RavenDb)
                files.UseFileSystem(filesRoot);
        });
        spark.Services.AddSparkStoredType<MintPlayer.Spark.Messaging.Models.SparkMessage>();
        spark.Services.AddSparkStoredType<MintPlayer.Spark.Messaging.Models.SparkMessageProgress>();
    }

    /// <summary>Files' store, where uploads and avatars are.</summary>
    protected IFileStore Files => Services.GetRequiredService<IFileStore>();

    /// <summary>The app's run-data store as <c>Program</c> registers it: RavenDB's attachments on RavenDB, Files' store elsewhere.</summary>
    protected IRunDataFiles RunData => runData ??= Services.RunData();

    /// <summary>Registers the store, a session per scope, Files' store and the run-data store, for a test's own container.</summary>
    protected IServiceCollection AddAppStore(IServiceCollection services) => services.AddAppStore(Services);

    /// <summary>
    /// Registers <paramref name="session"/> as every scope's session, with the store, Files' store and the run-data store,
    /// for a test that seeds, drives a service and reads back through one unit of work.
    /// </summary>
    protected IServiceCollection AddAppSession(IServiceCollection services, ISparkSession session)
        => services.AddAppSession(session, Services);

    public override async Task DisposeAsync()
    {
        await base.DisposeAsync();
        if (System.IO.Directory.Exists(filesRoot))
            System.IO.Directory.Delete(filesRoot, recursive: true);
    }
}

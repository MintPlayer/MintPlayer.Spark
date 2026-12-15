using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.FileSystem;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A test on Mercator's store, readied with Mercator's model, context and views on the test's own database (#777 M5): the
/// app is not booted. Files' store and the editor's snapshots are added as <c>Program</c> adds them, because the services
/// under test keep a drawing's objects in Files and its snapshots as documents. A test builds its own container for the
/// service it drives, with a fake user, and takes the store, a session and Files' store from the driver
/// (<see cref="AddAppStore"/>).
/// </summary>
public abstract class MercatorTest : SparkTestDriver<MercatorContext>
{
    public const string Directory = "Mercator/Mercator";

    private readonly string filesRoot = Path.Combine(Path.GetTempPath(), "mercator-tests-files-" + Guid.NewGuid().ToString("N"));

    /// <summary>
    /// What Mercator's <c>Program</c> needs outside Development, for a test that boots it (the route snapshot). A store
    /// without attachments keeps the content's files in a folder (<c>Mercator:Files:Root</c>); RavenDB keeps them as
    /// attachments, as in production.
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

    /// <summary>Files' store as <c>Program</c> sets it: RavenDB's attachments, or a folder of this test's own.</summary>
    protected override void ConfigureSpark(ISparkBuilder spark)
        => spark.AddFiles(files =>
        {
            if (Database.ProviderName != SparkStoreProviders.RavenDb)
                files.UseFileSystem(filesRoot);
        });

    /// <summary>The snapshots' documents, which <c>MercatorSnapshotContent</c> writes.</summary>
    protected override void ConfigureServices(IServiceCollection services) => services.AddEditorSnapshots();

    /// <summary>Files' store, where a cell's records, a raster's images and a report's parts are.</summary>
    protected IFileStore Files => Services.GetRequiredService<IFileStore>();

    /// <summary>Registers the store, a session per scope, and Files' store, for a test's own container.</summary>
    protected void AddAppStore(IServiceCollection services)
    {
        services.AddSingleton(Store);
        services.AddScoped(_ => Store.OpenSession());
        services.AddSingleton(Files);
        services.AddSingleton(Services.GetRequiredService<ISparkEntityFiles>());
    }

    /// <summary>The tiles' store (D27) for a test's own container, in a folder of this test's own.</summary>
    protected void AddTiles(IServiceCollection services, Action<Mercator.Services.MercatorTileOptions>? configure = null, Mercator.Services.ITileDisk? disk = null)
    {
        var options = new Mercator.Services.MercatorTileOptions
        {
            Root = System.IO.Path.Combine(filesRoot, "tiles"),
            // Independent of the machine's disk, and every test picture is tiled, however small.
            MinFreeBytes = 0,
            MinTilePixels = 1,
        };
        configure?.Invoke(options);
        services.AddSingleton(Microsoft.Extensions.Options.Options.Create(options));
        if (disk is null) services.AddSingleton<Mercator.Services.ITileDisk, Mercator.Services.DriveInfoTileDisk>();
        else services.AddSingleton(disk);
        services.AddSingleton<Mercator.Services.TileStore>();
    }

    public override async Task DisposeAsync()
    {
        await base.DisposeAsync();
        if (System.IO.Directory.Exists(filesRoot))
            System.IO.Directory.Delete(filesRoot, recursive: true);
    }
}

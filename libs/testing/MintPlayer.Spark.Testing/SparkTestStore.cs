using System.Reflection;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// What a test driver or a shared fixture tells the store it readies (#777 D2): the database to create, and the
/// application around it.
/// </summary>
internal interface ISparkTestStoreSetup
{
    /// <summary>The test assembly, whose nested fixture views are deployed only when armed.</summary>
    Assembly TestAssembly { get; }

    Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken);

    /// <summary><see langword="null"/>: the application's <c>App_Data</c> in the test output (D4).</summary>
    IEnumerable<EntityTypeFile>? Models { get; }

    IEnumerable<Type> Views { get; }

    void ConfigureSpark(ISparkBuilder spark);

    void ConfigureServices(IServiceCollection services);
}

/// <summary>
/// The store a test runs on, readied with no host (#777 D2, D3): a lazily created database, and on first use a service
/// provider holding <c>AddSpark</c>, the context, the database's provider and the test's own services, readied by
/// <see cref="SparkStoreStartup.PrepareAsync(IServiceProvider, CancellationToken)"/>. <see cref="SparkTestDriver{TContext}"/>
/// owns one per case and <see cref="SparkSharedDatabase{TContext}"/> one per class or collection.
/// </summary>
internal sealed class SparkTestStore<TContext> : IAsyncDisposable
    where TContext : SparkContext
{
    private static readonly JsonSerializerOptions ModelJson = new() { WriteIndented = true };

    private readonly ISparkTestStoreSetup setup;
    private readonly Lock databaseGate = new();
    private readonly Lock servicesGate = new();
    private ISparkTestDatabase? database;
    private ServiceProvider? services;
    private string? temporaryRoot;

    public SparkTestStore(ISparkTestStoreSetup setup)
    {
        ArgumentNullException.ThrowIfNull(setup);
        this.setup = setup;
    }

    /// <summary>Whether <see cref="Database"/> was read, so disposing has something to drop.</summary>
    public bool HasDatabase => database is not null;

    /// <summary>
    /// The database, created on the first read: a case that never reads it creates none. The wait runs on the thread
    /// pool, never on xUnit's synchronisation context.
    /// </summary>
    public ISparkTestDatabase Database
    {
        get
        {
            if (database is { } created)
                return created;
            lock (databaseGate)
                return database ??= Task.Run(() => setup.CreateDatabaseAsync(CancellationToken.None)).GetAwaiter().GetResult();
        }
    }

    /// <summary>The readied services, built on the first read.</summary>
    public IServiceProvider Services
    {
        get
        {
            if (services is { } built)
                return built;
            lock (servicesGate)
                return services ??= Build();
        }
    }

    public ISparkStore Store => Services.GetRequiredService<ISparkStore>();

    public Task SeedAsync(Func<ISparkSession, Task> seed, TimeSpan? timeout, CancellationToken cancellationToken)
        => SparkSeeding.SeedAsync(Services, seed, timeout, cancellationToken);

    public Task SeedFromJsonAsync(string[] paths)
        => SparkJsonFixtures.ImportAsync(Services, Database, [.. paths.Select(p => Path.IsPathRooted(p) ? p : Path.Combine(AppContext.BaseDirectory, p))]);

    public Task WaitForConsistencyAsync(TimeSpan? timeout, CancellationToken cancellationToken)
        => Database.WaitForConsistencyAsync(Services, timeout, cancellationToken);

    private ServiceProvider Build()
    {
        var contentRoot = ContentRoot();
        var armed = setup.Views.ToHashSet();
        var contextAssembly = typeof(TContext).Assembly;
        var testAssembly = setup.TestAssembly;
        var database = Database;

        var collection = new ServiceCollection();
        collection.AddLogging();
        collection.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        collection.AddSingleton<IHostEnvironment>(new TestHostEnvironment(contentRoot));
        collection.AddSpark(spark =>
        {
            database.UseProvider(spark);
            spark.UseContext<TContext>();
            // As SparkEndpointFactory's: a view nested in a test class deploys only when this test arms it.
            spark.Registry.IndexDeploymentFilter = type =>
                type.DeclaringType is null
                || (type.Assembly != contextAssembly && type.Assembly != testAssembly)
                || armed.Contains(type);
            setup.ConfigureSpark(spark);
        });
        database.ConfigureServices(collection);
        // One PBKDF2 iteration, as in SparkEndpointFactory: before the test's services, so a test about hashing can set
        // it back.
        collection.Configure<Microsoft.AspNetCore.Identity.PasswordHasherOptions>(o => o.IterationCount = 1);
        setup.ConfigureServices(collection);

        var provider = collection.BuildServiceProvider();
        try
        {
            // Armed before the step freezes the catalog.
            var catalog = provider.GetRequiredService<IIndexCatalog>();
            foreach (var view in armed)
                catalog.RegisterIndex(view);
            Task.Run(() => SparkStoreStartup.PrepareAsync(provider)).GetAwaiter().GetResult();
            return provider;
        }
        catch
        {
            provider.Dispose();
            throw;
        }
    }

    /// <summary>The test output (the application's <c>App_Data</c>, D4), or a folder of its own for code-given models.</summary>
    private string ContentRoot()
    {
        if (setup.Models is not { } models)
            return AppContext.BaseDirectory;

        temporaryRoot = Path.Combine(Path.GetTempPath(), "spark-test-store-" + Guid.NewGuid().ToString("N"));
        var modelDirectory = SparkAppData.Path(temporaryRoot, "Model");
        Directory.CreateDirectory(modelDirectory);
        foreach (var model in models)
            File.WriteAllText(Path.Combine(modelDirectory, model.PersistentObject.Name + ".json"), JsonSerializer.Serialize(model, ModelJson));
        return temporaryRoot;
    }

    /// <summary>The services first, then the database they used, then the folder: a case that read nothing disposes nothing.</summary>
    public async ValueTask DisposeAsync()
    {
        if (services is not null)
            await services.DisposeAsync();
        if (database is not null)
            await database.DisposeAsync();
        if (temporaryRoot is not null && Directory.Exists(temporaryRoot))
        {
            try
            {
                Directory.Delete(temporaryRoot, recursive: true);
            }
            catch (IOException)
            {
                // Best effort, as SparkEndpointFactory's.
            }
        }
    }

    /// <summary>The one host service a store reads: where the application's <c>App_Data</c> is.</summary>
    private sealed class TestHostEnvironment(string contentRoot) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Testing";
        public string ApplicationName { get; set; } = typeof(TContext).Assembly.GetName().Name ?? "Tests";
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}

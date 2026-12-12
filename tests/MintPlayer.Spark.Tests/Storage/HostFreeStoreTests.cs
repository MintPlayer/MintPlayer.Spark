using System.Linq.Expressions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Storage;

/// <summary>
/// #777 S1: a store readied with no host. A plain service collection holds <c>AddSpark</c>, the test database's provider
/// and a context. <see cref="SparkStoreStartup.PrepareAsync"/> then readies the store as <c>UseSpark</c> does: the schema,
/// then the views. No test server, no application <c>Program</c>.
/// </summary>
public class HostFreeStoreTests : SparkTestDriver
{
    public sealed class HostFreeContext : SparkContext;

    public class HfBook
    {
        public string? Id { get; set; }
        public string Title { get; set; } = string.Empty;
        public string Author { get; set; } = string.Empty;
    }

    public class HfAuthorCount
    {
        public string Author { get; set; } = string.Empty;
        public int Books { get; set; }
    }

    /// <summary>Books per author: a map-reduce, so RavenDB deploys an index and SQL a <c>GROUP BY</c> view.</summary>
    public sealed class HfBooksByAuthor : SparkView<HfAuthorCount>
    {
        public override Expression<Func<ISparkViewSource, IQueryable<HfAuthorCount>>> Map => s =>
            from b in s.Set<HfBook>()
            select new HfAuthorCount { Author = b.Author, Books = 1 };

        public override Expression<Func<IEnumerable<HfAuthorCount>, IEnumerable<HfAuthorCount>>> Reduce => rows =>
            from r in rows
            group r by r.Author into g
            select new HfAuthorCount { Author = g.Key, Books = g.Sum(x => x.Books) };
    }

    private readonly string contentRoot = Path.Combine(Path.GetTempPath(), "spark-host-free-" + Guid.NewGuid().ToString("N"));

    public override async Task DisposeAsync()
    {
        await base.DisposeAsync();
        if (Directory.Exists(contentRoot))
            Directory.Delete(contentRoot, recursive: true);
    }

    [Fact]
    public async Task A_store_readied_with_no_host_stores_documents_and_answers_a_view()
    {
        await using var provider = await ReadyAsync();
        var store = provider.GetRequiredService<ISparkStore>();
        using (var session = store.OpenSession())
        {
            await StoreBooksAsync(session);
            await session.SaveChangesAsync();
        }
        await Database.WaitForConsistencyAsync(provider);

        using var read = store.OpenSession();
        (await read.LoadAsync<HfBook>("HfBooks/orlando"))!.Title.Should().Be("Orlando");
        (await CountsAsync(read)).Should().Equal([("Austen", 2), ("Woolf", 1)]);
    }

    /// <summary>
    /// #777 S5: seeding returns once every query sees the seed, so a view is read right after it with no wait of the
    /// test's own. RavenDB waits on the indexes over the collections the save wrote; the others are current at commit.
    /// </summary>
    [Fact]
    public async Task A_view_reads_the_seed_right_after_SeedAsync()
    {
        await using var provider = await ReadyAsync();

        await SparkSeeding.SeedAsync(provider, StoreBooksAsync);

        using var read = provider.GetRequiredService<ISparkStore>().OpenSession();
        (await CountsAsync(read)).Should().Equal([("Austen", 2), ("Woolf", 1)]);
    }

    /// <summary>
    /// #777 M1: <c>UseSpark</c> and the host-free step ready a store alike, because <c>UseSpark</c> calls the step. Two
    /// databases get the same registrations: one is readied by a host's <c>UseSpark</c>, the other with no host. They end
    /// with the same shape (RavenDB's indexes; the relational tables, views and columns), and one seed reads the same in
    /// both.
    /// </summary>
    [Fact]
    public async Task A_store_readied_with_no_host_matches_one_readied_by_UseSpark()
    {
        await using var hosted = await Provider.CreateDatabaseAsync();
        await using var host = new SparkEndpointFactory<HostFreeContext>(
            hosted,
            [],
            configureServices: services => services.AddSparkStoredType<HfBook>(),
            configureSpark: spark => spark.Registry.IndexDeploymentFilter = type => type == typeof(HfBooksByAuthor),
            configureIndexCatalog: catalog => catalog.RegisterIndex(typeof(HfBooksByAuthor)));
        var hostServices = host.GetService<IServiceProvider>();
        await using var provider = await ReadyAsync();

        var shape = await StoreShapeAsync(provider);
        if (Database.ProviderName != "InMemory")
            shape.Should().Contain(name => name.Contains("HfBooksByAuthor", StringComparison.OrdinalIgnoreCase), "the view is part of the shape compared");
        shape.Should().Equal(await StoreShapeAsync(hostServices));

        await host.SeedAsync(StoreBooksAsync);
        await SparkSeeding.SeedAsync(provider, StoreBooksAsync);
        using var hostRead = host.GetService<ISparkStore>().OpenSession();
        using var read = provider.GetRequiredService<ISparkStore>().OpenSession();
        (await CountsAsync(read)).Should().Equal(await CountsAsync(hostRead));
    }

    /// <summary>
    /// #777 M4: the containers of one test take turns on its database in any order. A host whose model has a table the
    /// driver's lacks starts first, and the driver's store is readied after it, on its first use. The host still writes
    /// that table: a relational test database used to bring itself to the later model, and so dropped the host's table.
    /// </summary>
    [Fact]
    public async Task A_host_keeps_its_tables_when_the_drivers_store_is_readied_after_it()
    {
        await using var host = new SparkEndpointFactory<HostFreeContext>(
            Database,
            [],
            configureServices: services => services.AddSparkStoredType<HfBook>());
        var hostStore = host.GetService<ISparkStore>();

        // The driver's store, readied now: its model has no HfBook.
        Store.Should().NotBeNull();

        await host.SeedAsync(StoreBooksAsync);
        using var read = hostStore.OpenSession();
        (await read.LoadAsync<HfBook>("HfBooks/orlando"))!.Title.Should().Be("Orlando");
    }

    /// <summary>
    /// What a store holds after it is readied: RavenDB's index names, or the relational tables', views' and columns'
    /// names. InMemory keeps nothing outside the process, so it has none.
    /// </summary>
    private static async Task<List<string>> StoreShapeAsync(IServiceProvider services)
    {
        if (services.GetService<Raven.Client.Documents.IDocumentStore>() is { } raven
            && services.GetRequiredService<ISparkStore>().ProviderName == "RavenDB")
        {
            var names = await raven.Maintenance.SendAsync(new Raven.Client.Documents.Operations.Indexes.GetIndexNamesOperation(0, int.MaxValue));
            return [.. names.Order(StringComparer.Ordinal)];
        }
        if (services.GetService<MintPlayer.Spark.Relational.Storage.RelationalSparkStore>() is { } relational)
        {
            await using var context = relational.NewContext();
            var connection = Microsoft.EntityFrameworkCore.RelationalDatabaseFacadeExtensions.GetDbConnection(context.Database);
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT table_name, column_name FROM information_schema.columns
                WHERE table_schema NOT IN ('pg_catalog', 'information_schema', 'sys')
                """;
            var shape = new List<string>();
            await using (var reader = await command.ExecuteReaderAsync())
                while (await reader.ReadAsync())
                    shape.Add(reader.GetString(0) + "." + reader.GetString(1));
            return [.. shape.Order(StringComparer.Ordinal)];
        }
        return [];
    }

    /// <summary>A provider holding only <c>AddSpark</c>, the test database's provider and this class's types, readied.</summary>
    private async Task<ServiceProvider> ReadyAsync()
    {
        Directory.CreateDirectory(SparkAppData.Path(contentRoot, "Model"));
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.AddSingleton<IHostEnvironment>(new TestEnvironment(contentRoot));
        services.AddSpark(spark =>
        {
            Database.UseProvider(spark);
            spark.UseContext<HostFreeContext>();
            // Only this class's view: the test assembly's other fixture views are not this test's to deploy.
            spark.Registry.IndexDeploymentFilter = type => type == typeof(HfBooksByAuthor);
        });
        services.AddSparkStoredType<HfBook>();
        Database.ConfigureServices(services);

        var provider = services.BuildServiceProvider();
        // A nested fixture view is armed by hand, before the catalog freezes in the deployment.
        provider.GetRequiredService<IIndexCatalog>().RegisterIndex(typeof(HfBooksByAuthor));
        await SparkStoreStartup.PrepareAsync(provider);
        return provider;
    }

    private static async Task StoreBooksAsync(ISparkSession session)
    {
        await session.StoreAsync(new HfBook { Id = "HfBooks/emma", Title = "Emma", Author = "Austen" });
        await session.StoreAsync(new HfBook { Id = "HfBooks/persuasion", Title = "Persuasion", Author = "Austen" });
        await session.StoreAsync(new HfBook { Id = "HfBooks/orlando", Title = "Orlando", Author = "Woolf" });
    }

    private static async Task<List<(string, int)>> CountsAsync(ISparkSession session)
        => (await session.ToListAsync(session.Query<HfAuthorCount, HfBooksByAuthor>()))
            .OrderBy(c => c.Author)
            .Select(c => (c.Author, c.Books))
            .ToList();

    /// <summary>The one host service a store reads: where the application's <c>App_Data</c> is.</summary>
    private sealed class TestEnvironment(string contentRoot) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Testing";
        public string ApplicationName { get; set; } = nameof(HostFreeStoreTests);
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}

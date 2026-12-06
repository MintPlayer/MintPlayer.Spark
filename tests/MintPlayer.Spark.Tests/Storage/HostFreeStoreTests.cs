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

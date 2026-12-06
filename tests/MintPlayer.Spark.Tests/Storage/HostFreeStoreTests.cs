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

    [Fact]
    public async Task A_store_readied_with_no_host_stores_documents_and_answers_a_view()
    {
        var contentRoot = Path.Combine(Path.GetTempPath(), "spark-host-free-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(SparkAppData.Path(contentRoot, "Model"));
        try
        {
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

            await using var provider = services.BuildServiceProvider();
            // A nested fixture view is armed by hand, before the catalog freezes in the deployment.
            provider.GetRequiredService<IIndexCatalog>().RegisterIndex(typeof(HfBooksByAuthor));
            await SparkStoreStartup.PrepareAsync(provider);

            var store = provider.GetRequiredService<ISparkStore>();
            using (var session = store.OpenSession())
            {
                await session.StoreAsync(new HfBook { Id = "HfBooks/emma", Title = "Emma", Author = "Austen" });
                await session.StoreAsync(new HfBook { Id = "HfBooks/persuasion", Title = "Persuasion", Author = "Austen" });
                await session.StoreAsync(new HfBook { Id = "HfBooks/orlando", Title = "Orlando", Author = "Woolf" });
                await session.SaveChangesAsync();
            }
            await Database.WaitForConsistencyAsync(provider);

            using var read = store.OpenSession();
            (await read.LoadAsync<HfBook>("HfBooks/orlando"))!.Title.Should().Be("Orlando");
            var counts = await read.ToListAsync(read.Query<HfAuthorCount, HfBooksByAuthor>());
            counts.OrderBy(c => c.Author).Select(c => (c.Author, c.Books)).Should().Equal([("Austen", 2), ("Woolf", 1)]);
        }
        finally
        {
            if (Directory.Exists(contentRoot))
                Directory.Delete(contentRoot, recursive: true);
        }
    }

    /// <summary>The one host service a store reads: where the application's <c>App_Data</c> is.</summary>
    private sealed class TestEnvironment(string contentRoot) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Testing";
        public string ApplicationName { get; set; } = nameof(HostFreeStoreTests);
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}

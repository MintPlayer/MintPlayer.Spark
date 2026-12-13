using System.Linq.Expressions;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// #777 M2: the drivers behave alike on every store the test assembly's line can name. CI's SQL Server and PostgreSQL
/// legs run this class through its trait, and the RavenDB leg through the assembly's default.
/// </summary>
/// <remarks>Type names start with <c>Cf</c>: <c>ActionsResolver</c> matches actions classes by simple name.</remarks>
public class SparkTestDriverConformanceTests : SparkTestDriver<SparkTestDriverConformanceTests.CfContext>
{
    public sealed class CfContext : SparkContext;

    public class CfBook
    {
        public string? Id { get; set; }
        public string Title { get; set; } = string.Empty;
        public string Author { get; set; } = string.Empty;
    }

    public class CfAuthorCount
    {
        public string Author { get; set; } = string.Empty;
        public int Books { get; set; }
    }

    /// <summary>Books per author: a map-reduce, so RavenDB deploys an index and SQL a <c>GROUP BY</c> view.</summary>
    public sealed class CfBooksByAuthor : SparkView<CfAuthorCount>
    {
        public override Expression<Func<ISparkViewSource, IQueryable<CfAuthorCount>>> Map => s =>
            from b in s.Set<CfBook>()
            select new CfAuthorCount { Author = b.Author, Books = 1 };

        public override Expression<Func<IEnumerable<CfAuthorCount>, IEnumerable<CfAuthorCount>>> Reduce => rows =>
            from r in rows
            group r by r.Author into g
            select new CfAuthorCount { Author = g.Key, Books = g.Sum(x => x.Books) };
    }

    protected override IEnumerable<Type> Views => [typeof(CfBooksByAuthor)];

    protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<CfBook>();

    [Fact]
    public async Task A_seed_is_read_back_and_through_a_view_with_no_wait_of_the_tests_own()
    {
        await SeedAsync(StoreBooksAsync);

        using var session = OpenSession();
        (await session.LoadAsync<CfBook>("CfBooks/orlando"))!.Title.Should().Be("Orlando");
        (await CountsAsync(session)).Should().Equal([("Austen", 2), ("Woolf", 1)]);
    }

    [Fact]
    public async Task A_JSON_fixture_seeds_the_store_and_its_view()
    {
        var path = Path.Combine(Path.GetTempPath(), $"spark-conformance-{Guid.NewGuid():N}.json");
        await File.WriteAllTextAsync(path, """
            {
              "Results": [
                { "Title": "Emma", "Author": "Austen", "@metadata": { "@id": "CfBooks/emma", "@collection": "CfBooks" } },
                { "Title": "Orlando", "Author": "Woolf", "@metadata": { "@id": "CfBooks/orlando", "@collection": "CfBooks" } }
              ]
            }
            """);
        try
        {
            await SeedFromJsonAsync(path);
        }
        finally
        {
            File.Delete(path);
        }

        using var session = OpenSession();
        (await session.LoadAsync<CfBook>("CfBooks/emma"))!.Author.Should().Be("Austen");
        (await CountsAsync(session)).Should().Equal([("Austen", 1), ("Woolf", 1)]);
    }

    /// <summary>Two cases of one class, so on PostgreSQL the second is a copy of the first's template (D5).</summary>
    [Fact]
    public async Task A_second_case_of_the_same_model_starts_empty()
    {
        await SeedAsync(session => session.StoreAsync(new CfBook { Id = "CfBooks/persuasion", Title = "Persuasion", Author = "Austen" }));

        using var session = OpenSession();
        (await session.LoadAsync<CfBook>("CfBooks/emma")).Should().BeNull("each case has a database of its own");
        (await CountsAsync(session)).Should().Equal([("Austen", 1)]);
    }

    /// <summary>
    /// Classes run in parallel, so their cases ask for a copy of one template at the same moment, and on a relational
    /// store they share one EF model (D16). Each still writes to, and reads from, a database of its own.
    /// </summary>
    [Fact]
    public async Task Cases_of_one_model_side_by_side_each_have_a_database_of_their_own()
    {
        var probes = Enumerable.Range(0, 8).Select(_ => new Probe(Provider)).ToList();
        try
        {
            await Task.WhenAll(probes.Select((probe, i) => Task.Run(() => probe.SeedOneAsync($"Book {i}"))));

            for (var i = 0; i < probes.Count; i++)
                (await probes[i].TitleAsync()).Should().Be($"Book {i}");
        }
        finally
        {
            foreach (var probe in probes)
                await probe.DisposeAsync();
        }
    }

    [Fact]
    public async Task A_case_that_never_reads_the_store_creates_no_database()
    {
        var counting = new CountingProvider(Provider);
        var probe = new Probe(counting);

        await probe.InitializeAsync();
        await probe.DisposeAsync();

        counting.Created.Should().Be(0);
    }

    [Fact]
    public async Task Disposing_drops_the_database_it_created()
    {
        var counting = new CountingProvider(Provider);
        var probe = new Probe(counting);
        await probe.InitializeAsync();

        await probe.SeedOneAsync();
        await probe.DisposeAsync();

        counting.Created.Should().Be(1);
        counting.Disposed.Should().Be(1);
    }

    [Fact]
    public async Task The_shared_twin_keeps_one_database_for_every_case_that_borrows_it()
    {
        var counting = new CountingProvider(Provider);
        var shared = new SharedProbe(counting);
        try
        {
            await shared.SeedAsync(StoreBooksAsync);
            using (var session = shared.OpenSession())
                (await CountsAsync(session)).Should().Equal([("Austen", 2), ("Woolf", 1)]);
            await shared.SeedAsync(session => session.StoreAsync(new CfBook { Id = "CfBooks/mrs-dalloway", Title = "Mrs Dalloway", Author = "Woolf" }));
            using (var session = shared.OpenSession())
                (await CountsAsync(session)).Should().Equal([("Austen", 2), ("Woolf", 2)]);
        }
        finally
        {
            await shared.DisposeAsync();
        }

        counting.Created.Should().Be(1);
        counting.Disposed.Should().Be(1);
    }

    private static async Task StoreBooksAsync(ISparkSession session)
    {
        await session.StoreAsync(new CfBook { Id = "CfBooks/emma", Title = "Emma", Author = "Austen" });
        await session.StoreAsync(new CfBook { Id = "CfBooks/persuasion", Title = "Persuasion", Author = "Austen" });
        await session.StoreAsync(new CfBook { Id = "CfBooks/orlando", Title = "Orlando", Author = "Woolf" });
    }

    private static async Task<List<(string, int)>> CountsAsync(ISparkSession session)
        => (await session.ToListAsync(session.Query<CfAuthorCount, CfBooksByAuthor>()))
            .OrderBy(c => c.Author)
            .Select(c => (c.Author, c.Books))
            .ToList();

    /// <summary>A driver built by hand, so the test can see what it creates and drops.</summary>
    private sealed class Probe(ISparkTestDatabaseProvider provider) : SparkTestDriverBase<CfContext>
    {
        protected override ISparkTestDatabaseProvider Provider => provider;

        protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<CfBook>();

        public Task SeedOneAsync(string title = "Emma") => SeedAsync(session => session.StoreAsync(new CfBook { Id = "CfBooks/emma", Title = title, Author = "Austen" }));

        public async Task<string?> TitleAsync()
        {
            using var session = OpenSession();
            return (await session.LoadAsync<CfBook>("CfBooks/emma"))?.Title;
        }
    }

    private sealed class SharedProbe(ISparkTestDatabaseProvider provider) : SparkSharedDatabase<CfContext>
    {
        protected override ISparkTestDatabaseProvider Provider => provider;

        protected override IEnumerable<Type> Views => [typeof(CfBooksByAuthor)];

        protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<CfBook>();
    }

    /// <summary>Counts the databases a driver creates, and those it disposes.</summary>
    private sealed class CountingProvider(ISparkTestDatabaseProvider inner) : ISparkTestDatabaseProvider
    {
        public int Created;
        public int Disposed;

        public string Name => inner.Name;

        public async Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Created);
            return new Counted(await inner.CreateDatabaseAsync(cancellationToken), this);
        }

        private sealed class Counted(ISparkTestDatabase inner, CountingProvider owner) : ISparkTestDatabase
        {
            public string ProviderName => inner.ProviderName;
            public void UseProvider(MintPlayer.Spark.Abstractions.Builder.ISparkBuilder spark) => inner.UseProvider(spark);
            public void ConfigureServices(IServiceCollection services) => inner.ConfigureServices(services);
            public Task WaitForConsistencyAsync(IServiceProvider services, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
                => inner.WaitForConsistencyAsync(services, timeout, cancellationToken);

            public async ValueTask DisposeAsync()
            {
                Interlocked.Increment(ref owner.Disposed);
                await inner.DisposeAsync();
            }
        }
    }
}

using System.Reflection;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// The machinery of a Spark test with a database of its own per test case (#777 D2), on the provider a subclass names.
/// It carries no trait: <see cref="SparkTestDriver{TContext}"/> runs on the test assembly's line and carries
/// <c>SparkDatabase=Any</c>, and <c>RavenSparkTestDriver&lt;TContext&gt;</c> (MintPlayer.Spark.Testing.RavenDB) is pinned to
/// RavenDB.
/// </summary>
/// <remarks>
/// <para>Everything is created on first use, so a case that never reads the store creates no database:</para>
/// <list type="bullet">
/// <item><see cref="Database"/>, the case's own database, dropped in <see cref="DisposeAsync"/>.</item>
/// <item><see cref="Services"/>: <c>AddSpark</c> with <typeparamref name="TContext"/> and the database's provider, then
/// <see cref="ConfigureServices"/>, readied with no host by <see cref="SparkStoreStartup.PrepareAsync(IServiceProvider, CancellationToken)"/>
/// (D3). The model is the application's <c>App_Data</c> in the test output (D4), or <see cref="Models"/>.</item>
/// </list>
/// <para>For a test that goes through HTTP, boot a host on the same database:
/// <c>new SparkEndpointFactory&lt;TContext&gt;(Database, models)</c> (D7).</para>
/// </remarks>
public abstract class SparkTestDriverBase<TContext> : IAsyncLifetime, ISparkTestStoreSetup
    where TContext : SparkContext
{
    private readonly SparkTestStore<TContext> store;

    protected SparkTestDriverBase() => store = new SparkTestStore<TContext>(this);

    /// <summary>The database type this driver creates its database on.</summary>
    protected abstract ISparkTestDatabaseProvider Provider { get; }

    /// <summary>Creates the case's database. A pinned driver overrides it to create its store its own way.</summary>
    protected virtual Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken)
        => Provider.CreateDatabaseAsync(cancellationToken);

    /// <summary>
    /// The entity types, for a test with no application: written into a content root of the case's own. Leave it
    /// <see langword="null"/> to use the application's <c>App_Data</c>, which its build copies into the test output.
    /// </summary>
    protected virtual IEnumerable<EntityTypeFile>? Models => null;

    /// <summary>
    /// The views nested in test classes that this test deploys. A nested view is a fixture, and deploys only when
    /// armed here; a top-level view, as an application declares one, always deploys.
    /// </summary>
    protected virtual IEnumerable<Type> Views => [];

    /// <summary>Inside <c>AddSpark</c>, after the context and the provider: where modules are added.</summary>
    protected virtual void ConfigureSpark(ISparkBuilder spark)
    {
    }

    /// <summary>After <c>AddSpark</c> and the database's services: the test's own registrations and replacements.</summary>
    protected virtual void ConfigureServices(IServiceCollection services)
    {
    }

    /// <summary>This case's own database, created on first read and dropped in <see cref="DisposeAsync"/>.</summary>
    protected ISparkTestDatabase Database => store.Database;

    /// <summary>The readied services, built on first read and disposed in <see cref="DisposeAsync"/>.</summary>
    protected IServiceProvider Services => store.Services;

    /// <summary>The store under test. A pinned driver may hide it with its own client (RavenDB's <c>IDocumentStore</c>).</summary>
    protected ISparkStore Store => store.Store;

    /// <summary>A session on the store under test. Dispose it.</summary>
    protected ISparkSession OpenSession() => store.Store.OpenSession();

    /// <summary>
    /// Writes in a session of its own and returns once every query sees it (#777 S5): no wait of the test's own before
    /// a query.
    /// </summary>
    protected Task SeedAsync(Func<ISparkSession, Task> seed, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => store.SeedAsync(seed, timeout, cancellationToken);

    /// <summary>
    /// Seeds from JSON fixture files in RavenDB's query-result format, the same files on every store (#756 A7), then
    /// waits until every query sees them. Relative paths resolve against the test output.
    /// </summary>
    protected Task SeedFromJsonAsync(params string[] paths) => store.SeedFromJsonAsync(paths);

    /// <summary>Returns once what was written outside a seed (a background worker, the code under test) is visible to every query.</summary>
    protected Task WaitForConsistencyAsync(TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => store.WaitForConsistencyAsync(timeout, cancellationToken);

    public virtual Task InitializeAsync() => Task.CompletedTask;

    public virtual Task DisposeAsync() => store.DisposeAsync().AsTask();

    Assembly ISparkTestStoreSetup.TestAssembly => GetType().Assembly;
    Task<ISparkTestDatabase> ISparkTestStoreSetup.CreateDatabaseAsync(CancellationToken cancellationToken) => CreateDatabaseAsync(cancellationToken);
    IEnumerable<EntityTypeFile>? ISparkTestStoreSetup.Models => Models;
    IEnumerable<Type> ISparkTestStoreSetup.Views => Views;
    void ISparkTestStoreSetup.ConfigureSpark(ISparkBuilder spark) => ConfigureSpark(spark);
    void ISparkTestStoreSetup.ConfigureServices(IServiceCollection services) => ConfigureServices(services);
}

/// <summary>
/// The provider-neutral base class for a Spark test with a database of its own per test case (#777 D2). The database
/// type is the one the test assembly's line names, <c>[assembly: SparkTestDatabase&lt;TProvider&gt;]</c>, which the
/// referenced provider testing package adds (D6), so the test runs on RavenDB, SQL Server, PostgreSQL and InMemory
/// without a line of provider code.
/// </summary>
/// <remarks>
/// <code>
/// public class CarTests : SparkTestDriver&lt;FleetContext&gt;
/// {
///     [Fact]
///     public async Task A_car_is_found_by_plate()
///     {
///         await SeedAsync(session =&gt; session.StoreAsync(new Car { Plate = "ABC-123" }));
///         using var session = OpenSession();
///         ...
///     }
/// }
/// </code>
/// <para>It carries the trait <c>SparkDatabase=Any</c> (<see cref="SparkTestTraits"/>), so a CI leg per database
/// selects every class on it. A test that pins one database's behaviour uses that provider's driver
/// (<c>RavenSparkTestDriver&lt;TContext&gt;</c>). For one database per test class or collection, use
/// <see cref="SparkSharedDatabase{TContext}"/>.</para>
/// </remarks>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public abstract class SparkTestDriver<TContext> : SparkTestDriverBase<TContext>
    where TContext : SparkContext
{
    /// <summary>The test assembly's database type, from its line.</summary>
    protected override ISparkTestDatabaseProvider Provider => SparkTestDatabases.For(GetType().Assembly);
}

/// <summary>
/// The provider-neutral driver for a test with no model of its own, which boots its hosts on <c>Database</c>:
/// <see cref="SparkTestDriver{TContext}"/> on an <see cref="EmptySparkContext"/>.
/// </summary>
public abstract class SparkTestDriver : SparkTestDriver<EmptySparkContext>;

/// <summary>A context with no sets, for a test that needs a store and no model of its own.</summary>
public sealed class EmptySparkContext : SparkContext;

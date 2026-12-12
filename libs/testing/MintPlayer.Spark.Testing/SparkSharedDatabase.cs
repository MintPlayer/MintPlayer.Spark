using System.Reflection;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// One database for a whole test class or collection, on the test assembly's database type (#777 D2, D5): the shared
/// twin of <see cref="SparkTestDriver{TContext}"/>, with the same members. Use it as an xUnit class or collection
/// fixture, with <see cref="SparkSharedTestDriver{TContext}"/>, which borrows it:
/// <code>
/// public class CarQueryTests(SparkSharedDatabase&lt;FleetContext&gt; shared)
///     : SparkSharedTestDriver&lt;FleetContext&gt;(shared), IClassFixture&lt;SparkSharedDatabase&lt;FleetContext&gt;&gt;
/// </code>
/// Tests in the class see each other's rows: scope what they write (<see cref="SparkSharedTestDriver{TContext}.Scope"/>).
/// </summary>
/// <remarks>
/// <para>Derive from it to give the fixture models, views or services of its own; the derived fixture then names its
/// own assembly. Used as is, it takes the test assembly from the first <see cref="SparkSharedTestDriver{TContext}"/>
/// that borrows it, because only the test class knows the assembly that has the line.</para>
/// <para>Everything is created on first use, as the driver's is.</para>
/// </remarks>
public class SparkSharedDatabase<TContext> : IAsyncLifetime, ISparkTestStoreSetup
    where TContext : SparkContext
{
    private readonly SparkTestStore<TContext> store;
    private Assembly? borrower;

    public SparkSharedDatabase() => store = new SparkTestStore<TContext>(this);

    /// <summary>
    /// The test assembly: a derived fixture's own, or the first borrowing driver's.
    /// </summary>
    protected Assembly TestAssembly
        => GetType().Assembly != typeof(SparkSharedDatabase<>).Assembly
            ? GetType().Assembly
            : borrower ?? throw new InvalidOperationException(
                $"{GetType().Name} is used as is, so it takes the test assembly from a SparkSharedTestDriver<{typeof(TContext).Name}> "
                + "that borrows it. Derive the test class from that driver, or derive a fixture of your own in the test assembly.");

    /// <summary>The test assembly's database type, from its line.</summary>
    protected virtual ISparkTestDatabaseProvider Provider => SparkTestDatabases.For(TestAssembly);

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.Models"/>
    protected virtual IEnumerable<EntityTypeFile>? Models => null;

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.Views"/>
    protected virtual IEnumerable<Type> Views => [];

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.ConfigureSpark"/>
    protected virtual void ConfigureSpark(ISparkBuilder spark)
    {
    }

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.ConfigureServices"/>
    protected virtual void ConfigureServices(IServiceCollection services)
    {
    }

    /// <summary>The shared database, created on first read and dropped when the fixture is disposed.</summary>
    public ISparkTestDatabase Database => store.Database;

    /// <summary>The readied services, built on first read.</summary>
    public IServiceProvider Services => store.Services;

    /// <summary>The store under test.</summary>
    public ISparkStore Store => store.Store;

    /// <summary>A session on the store under test. Dispose it.</summary>
    public ISparkSession OpenSession() => store.Store.OpenSession();

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.SeedAsync"/>
    public Task SeedAsync(Func<ISparkSession, Task> seed, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => store.SeedAsync(seed, timeout, cancellationToken);

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.SeedFromJsonAsync"/>
    public Task SeedFromJsonAsync(params string[] paths) => store.SeedFromJsonAsync(paths);

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.WaitForConsistencyAsync"/>
    public Task WaitForConsistencyAsync(TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => store.WaitForConsistencyAsync(timeout, cancellationToken);

    /// <summary>Called by a borrowing driver: the test class's assembly, for a fixture used as is.</summary>
    internal void Borrow(Assembly testAssembly) => borrower ??= testAssembly;

    public virtual Task InitializeAsync() => Task.CompletedTask;

    public virtual Task DisposeAsync() => store.DisposeAsync().AsTask();

    Assembly ISparkTestStoreSetup.TestAssembly => TestAssembly;
    Task<ISparkTestDatabase> ISparkTestStoreSetup.CreateDatabaseAsync(CancellationToken cancellationToken) => Provider.CreateDatabaseAsync(cancellationToken);
    IEnumerable<EntityTypeFile>? ISparkTestStoreSetup.Models => Models;
    IEnumerable<Type> ISparkTestStoreSetup.Views => Views;
    void ISparkTestStoreSetup.ConfigureSpark(ISparkBuilder spark) => ConfigureSpark(spark);
    void ISparkTestStoreSetup.ConfigureServices(IServiceCollection services) => ConfigureServices(services);
}

/// <summary>
/// The base class for tests on a <see cref="SparkSharedDatabase{TContext}"/>: the class's database and store, per case.
/// It carries the trait <c>SparkDatabase=Any</c> (<see cref="SparkTestTraits"/>); a class that takes the fixture without
/// this base declares the trait itself.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public abstract class SparkSharedTestDriver<TContext> : IAsyncLifetime
    where TContext : SparkContext
{
    protected SparkSharedTestDriver(SparkSharedDatabase<TContext> shared)
    {
        ArgumentNullException.ThrowIfNull(shared);
        Shared = shared;
        shared.Borrow(GetType().Assembly);
    }

    /// <summary>The fixture. Disposing it is xUnit's job.</summary>
    protected SparkSharedDatabase<TContext> Shared { get; }

    /// <summary>The class's database.</summary>
    protected ISparkTestDatabase Database => Shared.Database;

    /// <summary>The class's readied services.</summary>
    protected IServiceProvider Services => Shared.Services;

    /// <summary>The store under test.</summary>
    protected ISparkStore Store => Shared.Store;

    /// <summary>A session on the store under test. Dispose it.</summary>
    protected ISparkSession OpenSession() => Shared.OpenSession();

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.SeedAsync"/>
    protected Task SeedAsync(Func<ISparkSession, Task> seed, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => Shared.SeedAsync(seed, timeout, cancellationToken);

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.SeedFromJsonAsync"/>
    protected Task SeedFromJsonAsync(params string[] paths) => Shared.SeedFromJsonAsync(paths);

    /// <inheritdoc cref="SparkTestDriverBase{TContext}.WaitForConsistencyAsync"/>
    protected Task WaitForConsistencyAsync(TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => Shared.WaitForConsistencyAsync(timeout, cancellationToken);

    /// <summary>A prefix unique to this test case, for the keys and names it writes into the shared database.</summary>
    protected string Scope { get; } = $"t{Guid.NewGuid().ToString("N")[..8]}";

    public virtual Task InitializeAsync() => Task.CompletedTask;

    public virtual Task DisposeAsync() => Task.CompletedTask;
}

/// <summary>
/// The shared database for tests with no model of their own, which boot their hosts on <c>Database</c>:
/// <see cref="SparkSharedDatabase{TContext}"/> on an <see cref="EmptySparkContext"/>. Derive from it for a fixture that
/// also owns a host.
/// </summary>
public class SparkSharedDatabase : SparkSharedDatabase<EmptySparkContext>;

/// <summary>The base class for tests on a <see cref="SparkSharedDatabase"/>.</summary>
public abstract class SparkSharedTestDriver(SparkSharedDatabase shared) : SparkSharedTestDriver<EmptySparkContext>(shared);

using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;

namespace CodeCoverage.Tests._Infrastructure;

/// <summary>
/// One booted application on a database of its own, shared by the tests of a class or a collection (#777 M6): the store
/// is the test's (<c>SparkTestDatabase.cs</c>), so the classes on it run on every store. A test seeds and reads back
/// through the host's own store (<see cref="Store"/>), which declares every stored type <c>Program</c> registers, the
/// libraries' included; the driver's container declares only the app's context.
/// </summary>
/// <remarks>
/// A class that takes a fixture derived from this one carries <c>SparkDatabase=Any</c> itself, so CI's other stores run it.
/// </remarks>
public abstract class CoverageHostFixture : SparkSharedDatabase<CoverageSparkContext>
{
    public CoverageWebAppFactory Factory { get; private set; } = null!;

    /// <summary>The application, configured for this fixture: settings and service overrides.</summary>
    protected abstract CoverageWebAppFactory CreateFactory();

    /// <summary>After the boot, before any test: seeding the fixture's shared data.</summary>
    protected virtual Task OnBootedAsync() => Task.CompletedTask;

    /// <summary>The host's store: for seeding, and for reading back past the requests a test makes.</summary>
    public new ISparkStore Store => Factory.Services.GetRequiredService<ISparkStore>();

    /// <summary>A session on the host's store.</summary>
    public new ISparkSession OpenSession() => Store.OpenSession();

    /// <summary>Waits until the host's views have caught up with every write, for a test that seeds before it asks.</summary>
    public Task WaitForViewsAsync() => Database.WaitForConsistencyAsync(Factory.Services);

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        Factory = CreateFactory();

        // Force the host to start here rather than inside whichever test happens to run first, so a
        // startup failure is attributed to the fixture instead of to an unrelated assertion.
        _ = Factory.CreateClient();
        await OnBootedAsync();
    }

    /// <summary>
    /// Tears the fixture down in two independent steps, the host and then the database, neither of which may throw.
    /// </summary>
    /// <remarks>
    /// A fixture teardown fault is reported by xUnit as a <b>Test Class Cleanup Failure</b>, and
    /// that is much worse than it sounds: <c>dotnet test</c> prints
    /// <c>Passed! - Failed: 0, Passed: 378</c> and then <b>exits 1</b>. So the test list is green,
    /// the summary line says everything passed, and the build is red — and under Nx the task simply
    /// reports as failed with the cause nowhere in the output, because only the first line of the
    /// exception survives its log. It cost a CI run to find that the tests were never the problem.
    /// <para>
    /// Both faults seen came from disposal, not from the tests: an <c>AggregateException</c> locally
    /// and a <c>NullReferenceException</c> in CI, intermittently and on unchanged code. Disposing a
    /// host and a database is exactly where the documented teardown race lives, so these steps are
    /// ordered, guarded, and independent — the host failing must not skip the database after it,
    /// since leaving a database undisposed would poison the rest of the assembly.
    /// </para>
    /// <para>
    /// Faults are printed rather than swallowed. Ignoring them silently would trade a confusing red
    /// build for an invisible resource leak, and the point here is only that <b>teardown noise must
    /// not be reported as a test failure</b> — not that it stops mattering.
    /// </para>
    /// </remarks>
    public override async Task DisposeAsync()
    {
        if (Factory is not null)
        {
            try { await Factory.DisposeAsync(); }
            catch (Exception ex) { Console.WriteLine($"[{GetType().Name}] host disposal faulted: {ex}"); }
        }

        try { await base.DisposeAsync(); }
        catch (Exception ex) { Console.WriteLine($"[{GetType().Name}] test database disposal faulted: {ex}"); }
    }
}

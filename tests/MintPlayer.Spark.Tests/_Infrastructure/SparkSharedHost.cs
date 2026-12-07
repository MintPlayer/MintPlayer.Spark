using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>
/// One database AND one booted Spark host for a whole test class, on the test assembly's database type (#777 D7): the
/// shared twin with a host. The test class borrows it as its database:
/// <code>
/// public class PeopleTests(PeopleHost host) : SparkSharedTestDriver(host), IClassFixture&lt;PeopleHost&gt;
/// </code>
/// </summary>
/// <remarks>
/// The cases of the class share the database, so each scopes what it writes (<c>Scope</c>) and asserts only on its own
/// records.
/// </remarks>
public abstract class SparkSharedHost<TContext> : SparkSharedDatabase
    where TContext : SparkContext
{
    /// <summary>The class's host. Do not dispose it: the fixture owns it.</summary>
    public SparkEndpointFactory<TContext> Factory { get; private set; } = null!;

    /// <summary>Builds the host against <see cref="SparkSharedDatabase{TContext}.Database"/>, once per class.</summary>
    protected abstract SparkEndpointFactory<TContext> CreateFactory();

    /// <summary>
    /// Runs once, after the database exists and before the host boots: where a class seeds data its host must find at
    /// startup. Seeds that may follow the boot go in an <see cref="InitializeAsync"/> override after
    /// <c>base.InitializeAsync()</c>.
    /// </summary>
    protected virtual Task BeforeHostAsync() => Task.CompletedTask;

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        await BeforeHostAsync();
        Factory = CreateFactory();
    }

    public override async Task DisposeAsync()
    {
        if (Factory is not null)
            await Factory.DisposeAsync();
        await base.DisposeAsync();
    }
}

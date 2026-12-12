using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;

namespace CodeCoverage.Tests._Infrastructure;

/// <summary>
/// #693 M11 (D16): code written against the storage-agnostic <see cref="ISparkSession"/>, run one scope at a time. The
/// store is the test's (#777): the classes that used to run each case on the in-memory store and on RavenDB run on every
/// store CI's legs pick.
/// </summary>
public static class SparkStores
{
    /// <summary>Runs <paramref name="work"/> on a session of its own scope, as one message or request would.</summary>
    public static async Task InScopeAsync(this ServiceProvider provider, Func<ISparkSession, Task> work)
    {
        using var scope = provider.CreateScope();
        await work(scope.ServiceProvider.GetRequiredService<ISparkSession>());
    }
}

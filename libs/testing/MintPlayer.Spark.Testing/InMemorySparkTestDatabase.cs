using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Storage.InMemory;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// InMemory as a test database (#536 D35). InMemory is no database, so it needs no package beyond this one: a project
/// names it with <c>[assembly: SparkTestDatabase&lt;InMemorySparkTestDatabaseProvider&gt;]</c> (#777 D6).
/// </summary>
public sealed class InMemorySparkTestDatabaseProvider : ISparkTestDatabaseProvider
{
    public string Name => "InMemory";

    public Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken = default)
        => Task.FromResult<ISparkTestDatabase>(new InMemorySparkTestDatabase());
}

/// <summary>One in-memory database, shared by every host the test builds on it.</summary>
public sealed class InMemorySparkTestDatabase : ISparkTestDatabase
{
    private readonly InMemoryDatabase database = new();

    public string ProviderName => "InMemory";

    public void UseProvider(ISparkBuilder spark) => spark.UseInMemory();

    public void ConfigureServices(IServiceCollection services)
    {
        services.RemoveAll<InMemoryDatabase>();
        services.AddSingleton(database);
    }

    public Task WaitForConsistencyAsync(IServiceProvider services, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => Task.CompletedTask;

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}

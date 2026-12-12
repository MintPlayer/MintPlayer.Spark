using System.Collections.Concurrent;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Registry;

/// <summary>
/// The registry's store (D11): a Spark store of its own, built in a child service container through the ordinary
/// provider call the app passes to <see cref="SparkReplicationOptions.UseRegistry"/>, or a process-wide dictionary
/// (<see cref="SparkReplicationOptions.UseInMemoryRegistry"/>). Only its <see cref="ISparkAtomicValues"/> are used.
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class RegistryStore : IAsyncDisposable
{
    private static readonly ConcurrentDictionary<string, InMemoryRegistryValues> InMemory = new(StringComparer.Ordinal);

    [Inject] private readonly IOptions<SparkReplicationOptions> options;
    [Inject] private readonly IServiceProvider services;
    [Inject] private readonly ILogger<RegistryStore> logger;

    private readonly SemaphoreSlim gate = new(1, 1);
    private ServiceProvider? child;
    private ISparkAtomicValues? values;

    /// <summary>The values, the store made ready on first use (the database, and a relational store's framework tables).</summary>
    public async Task<ISparkAtomicValues> GetValuesAsync(CancellationToken cancellationToken = default)
    {
        if (values is not null)
            return values;

        await gate.WaitAsync(cancellationToken);
        try
        {
            if (values is not null)
                return values;

            var configured = options.Value;
            if (configured.InMemoryRegistryName is { } name)
            {
                if (!services.GetRequiredService<IHostEnvironment>().IsDevelopment())
                    logger.LogWarning(
                        "The replication registry '{Name}' is in this process's memory: it is lost when the process stops, and modules in other processes never see it. Use it for tests only; configure UseRegistry(...) with a persistent store.",
                        name);
                return values = InMemory.GetOrAdd(name, _ => new InMemoryRegistryValues());
            }

            var configure = configured.RegistryStore
                ?? throw new InvalidOperationException(
                    "Spark Replication needs a registry shared by the modules: call SparkReplicationOptions.UseRegistry(registry => registry.UseRavenDb(...)) "
                    + "(or UseSqlServer, UsePostgreSql), or UseInMemoryRegistry() in tests.");

            var collection = new ServiceCollection();
            collection.AddSingleton(services.GetRequiredService<ILoggerFactory>());
            collection.AddSingleton(typeof(ILogger<>), typeof(Logger<>));
            collection.AddSingleton(services.GetRequiredService<IHostEnvironment>());
            // The registry has no app model: a relational provider gets no tables of its own (only the framework's).
            collection.AddSingleton<ISparkStoredTypes>(NoStoredTypes.Instance);
            configure(new RegistryBuilder(collection));
            child = collection.BuildServiceProvider();

            if (child.GetService<ISparkStoreBootstrap>() is { } bootstrap)
                await bootstrap.EnsureFrameworkAsync(cancellationToken);
            return values = child.GetRequiredService<ISparkAtomicValues>();
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>Forgets the in-memory registry <paramref name="name"/>, for a test that starts over.</summary>
    internal static void ResetInMemory(string name) => InMemory.TryRemove(name, out _);

    public async ValueTask DisposeAsync()
    {
        if (child is not null)
            await child.DisposeAsync();
        gate.Dispose();
    }

    private sealed class RegistryBuilder(IServiceCollection services) : ISparkBuilder
    {
        public IServiceCollection Services { get; } = services;
        public IConfiguration? Configuration => null;
        public SparkModuleRegistry Registry { get; } = new();
    }

    private sealed class NoStoredTypes : ISparkStoredTypes
    {
        public static readonly NoStoredTypes Instance = new();
        public IReadOnlyCollection<Type> Types => [];
        public Guid? AttributeId(Type type, string property) => null;
    }
}

/// <summary>A registry in this process's memory (<see cref="SparkReplicationOptions.UseInMemoryRegistry"/>).</summary>
internal sealed class InMemoryRegistryValues : ISparkAtomicValues
{
    private readonly Dictionary<string, SparkAtomicValue> values = new(StringComparer.Ordinal);
    private readonly Lock gate = new();
    private long version;

    public Task<SparkAtomicValue?> GetAsync(string key, CancellationToken cancellationToken = default)
    {
        lock (gate)
            return Task.FromResult(values.GetValueOrDefault(key));
    }

    public Task<SparkAtomicValue?> TryPutAsync(string key, string value, long expectedVersion, CancellationToken cancellationToken = default)
    {
        lock (gate)
        {
            if ((values.TryGetValue(key, out var current) ? current.Version : 0) != expectedVersion)
                return Task.FromResult<SparkAtomicValue?>(null);
            var stored = new SparkAtomicValue(key, value, ++version);
            values[key] = stored;
            return Task.FromResult<SparkAtomicValue?>(stored);
        }
    }

    public Task<bool> TryDeleteAsync(string key, long expectedVersion, CancellationToken cancellationToken = default)
    {
        lock (gate)
            return Task.FromResult(values.TryGetValue(key, out var current) && current.Version == expectedVersion && values.Remove(key));
    }
}

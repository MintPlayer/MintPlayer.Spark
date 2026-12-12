using System.Text.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Registry;

/// <summary>
/// The shared registry (D11): the modules, their feeds and the state of each pair, as compare-and-swap values of a store
/// of its own (<see cref="RegistryStore"/>). No schema: every provider has the values.
/// </summary>
internal interface IReplicationRegistry
{
    Task<RegisteredModule?> FindAsync(string name, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<RegisteredModule>> ListAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Writes <paramref name="module"/>. A thumbprint pinned by an earlier registration is kept, and a different one is
    /// refused: a certificate is rotated by an operator deleting the entry, never by a module overwriting it.
    /// </summary>
    Task RegisterAsync(RegisteredModule module, CancellationToken cancellationToken = default);

    /// <summary>Removes a module, for an operator rotating its certificate or retiring it.</summary>
    Task UnregisterAsync(string name, CancellationToken cancellationToken = default);

    Task<PairState?> GetPairAsync(string owner, string consumer, CancellationToken cancellationToken = default);
    Task<PairState> UpdatePairAsync(string owner, string consumer, Func<PairState?, PairState> update, CancellationToken cancellationToken = default);
}

[Register(typeof(IReplicationRegistry), ServiceLifetime.Singleton)]
internal sealed partial class ReplicationRegistry : IReplicationRegistry
{
    [Inject] private readonly RegistryStore store;

    private const string Prefix = "spark-replication/";
    private const string IndexKey = Prefix + "index";
    private const int Attempts = 20;

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    internal static string ModuleKey(string name) => $"{Prefix}modules/{name.ToLowerInvariant()}";
    internal static string PairKey(string owner, string consumer) => $"{Prefix}pairs/{owner.ToLowerInvariant()}/{consumer.ToLowerInvariant()}";

    public async Task<RegisteredModule?> FindAsync(string name, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(name))
            return null;
        var values = await store.GetValuesAsync(cancellationToken);
        var value = await values.GetAsync(ModuleKey(name), cancellationToken);
        return value is null ? null : JsonSerializer.Deserialize<RegisteredModule>(value.Value, Json);
    }

    public async Task<IReadOnlyList<RegisteredModule>> ListAsync(CancellationToken cancellationToken = default)
    {
        var values = await store.GetValuesAsync(cancellationToken);
        var modules = new List<RegisteredModule>();
        foreach (var name in await ReadIndexAsync(values, cancellationToken))
        {
            if (await FindAsync(name, cancellationToken) is { } module)
                modules.Add(module);
        }
        return modules;
    }

    public async Task RegisterAsync(RegisteredModule module, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(module);
        var values = await store.GetValuesAsync(cancellationToken);
        var key = ModuleKey(module.Name);

        for (var attempt = 1; ; attempt++)
        {
            var current = await values.GetAsync(key, cancellationToken);
            var toWrite = module;
            if (current is not null && JsonSerializer.Deserialize<RegisteredModule>(current.Value, Json) is { } existing)
            {
                if (!string.IsNullOrEmpty(existing.CertificateThumbprint)
                    && !string.IsNullOrEmpty(module.CertificateThumbprint)
                    && !string.Equals(existing.CertificateThumbprint, module.CertificateThumbprint, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException(
                        $"Module '{module.Name}' is already registered with a different client-certificate thumbprint. "
                        + $"Rotate it by deleting the registry value '{key}' first, never by overwriting it.");
                }

                toWrite = module with { CertificateThumbprint = existing.CertificateThumbprint is { Length: > 0 } pinned ? pinned : module.CertificateThumbprint };
            }

            if (await values.TryPutAsync(key, JsonSerializer.Serialize(toWrite, Json), current?.Version ?? 0, cancellationToken) is not null)
                break;
            if (attempt >= Attempts)
                throw new InvalidOperationException($"Could not register module '{module.Name}': the registry value kept changing.");
        }

        await UpdateIndexAsync(values, names => names.Add(module.Name), cancellationToken);
    }

    public async Task UnregisterAsync(string name, CancellationToken cancellationToken = default)
    {
        var values = await store.GetValuesAsync(cancellationToken);
        for (var attempt = 1; attempt <= Attempts; attempt++)
        {
            var current = await values.GetAsync(ModuleKey(name), cancellationToken);
            if (current is null || await values.TryDeleteAsync(current.Key, current.Version, cancellationToken))
                break;
        }
        await UpdateIndexAsync(values, names => names.RemoveWhere(n => string.Equals(n, name, StringComparison.OrdinalIgnoreCase)), cancellationToken);
    }

    public async Task<PairState?> GetPairAsync(string owner, string consumer, CancellationToken cancellationToken = default)
    {
        var values = await store.GetValuesAsync(cancellationToken);
        var value = await values.GetAsync(PairKey(owner, consumer), cancellationToken);
        return value is null ? null : JsonSerializer.Deserialize<PairState>(value.Value, Json);
    }

    public async Task<PairState> UpdatePairAsync(string owner, string consumer, Func<PairState?, PairState> update, CancellationToken cancellationToken = default)
    {
        var values = await store.GetValuesAsync(cancellationToken);
        var key = PairKey(owner, consumer);
        for (var attempt = 1; ; attempt++)
        {
            var current = await values.GetAsync(key, cancellationToken);
            var next = update(current is null ? null : JsonSerializer.Deserialize<PairState>(current.Value, Json));
            if (await values.TryPutAsync(key, JsonSerializer.Serialize(next, Json), current?.Version ?? 0, cancellationToken) is not null)
                return next;
            if (attempt >= Attempts)
                throw new InvalidOperationException($"Could not update the replication state of {owner} → {consumer}: it kept changing.");
        }
    }

    private static async Task<SortedSet<string>> ReadIndexAsync(ISparkAtomicValues values, CancellationToken cancellationToken)
    {
        var index = await values.GetAsync(IndexKey, cancellationToken);
        return new SortedSet<string>(
            index is null ? [] : JsonSerializer.Deserialize<string[]>(index.Value, Json) ?? [],
            StringComparer.OrdinalIgnoreCase);
    }

    private static async Task UpdateIndexAsync(ISparkAtomicValues values, Action<SortedSet<string>> change, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            var current = await values.GetAsync(IndexKey, cancellationToken);
            var names = new SortedSet<string>(
                current is null ? [] : JsonSerializer.Deserialize<string[]>(current.Value, Json) ?? [],
                StringComparer.OrdinalIgnoreCase);
            var before = names.Count;
            var snapshot = names.ToArray();
            change(names);
            if (current is not null && names.SetEquals(snapshot) && names.Count == before)
                return;
            if (await values.TryPutAsync(IndexKey, JsonSerializer.Serialize(names.ToArray(), Json), current?.Version ?? 0, cancellationToken) is not null)
                return;
            if (attempt >= Attempts)
                throw new InvalidOperationException("Could not update the registry's module index: it kept changing.");
        }
    }
}

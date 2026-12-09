using System.Text.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Services;

/// <summary>A refused write-back, kept until the row's next write-back is accepted (D12): the copy's <i>refused</i> badge.</summary>
internal sealed record WriteBackRefusal(string Owner, string Reason, DateTime RefusedAtUtc);

/// <summary>
/// The consumer's refused write-backs, as compare-and-swap values of its own store: no schema on any provider.
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class WriteBackRefusals
{
    [Inject] private readonly ISparkAtomicValues values;

    private static string Key(string collection, string id) => $"spark-replication/refused/{collection.ToLowerInvariant()}/{id}";

    public async Task<WriteBackRefusal?> GetAsync(string collection, string id, CancellationToken cancellationToken = default)
    {
        var value = await values.GetAsync(Key(collection, id), cancellationToken);
        return value is null ? null : JsonSerializer.Deserialize<WriteBackRefusal>(value.Value);
    }

    public async Task SetAsync(string collection, string id, WriteBackRefusal refusal, CancellationToken cancellationToken = default)
    {
        var key = Key(collection, id);
        var json = JsonSerializer.Serialize(refusal);
        for (var attempt = 0; attempt < 10; attempt++)
        {
            var current = await values.GetAsync(key, cancellationToken);
            if (await values.TryPutAsync(key, json, current?.Version ?? 0, cancellationToken) is not null)
                return;
        }
    }

    public async Task ClearAsync(string collection, string id, CancellationToken cancellationToken = default)
    {
        var key = Key(collection, id);
        for (var attempt = 0; attempt < 10; attempt++)
        {
            var current = await values.GetAsync(key, cancellationToken);
            if (current is null || await values.TryDeleteAsync(key, current.Version, cancellationToken))
                return;
        }
    }
}

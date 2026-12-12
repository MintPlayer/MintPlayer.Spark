using System.Text.Json;
using BenchmarkDotNet.Attributes;
using MintPlayer.Spark.Benchmarks.Fixture;
using MintPlayer.Spark.Endpoints.PersistentObject;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B9 (docs/stj_source_generation_PRD.md, plan M0): reading a save's request body, the direction #701 never measured on its
/// own (PRD F1). The body is the order B4 writes (three AsDetail lines, an AsDetail address, a reference, a reference
/// list, every scalar kind), wrapped as <c>POST /spark/po/update</c> receives it, and read into the endpoint's own
/// <see cref="PersistentObjectRequest"/> with the host's options.
/// </summary>
[MemoryDiagnoser]
public class DeserializationBenchmarks
{
    private BmHost host = null!;
    private JsonSerializerOptions options = null!;
    private byte[] saveBody = null!;

    [GlobalSetup]
    public void Setup()
    {
        host = BmHost.Start();
        options = host.JsonOptions;
        using var scope = host.Factory.CreateScope();
        var order = scope.ServiceProvider.GetRequiredService<IEntityMapper>().AsSystem()
            .ToPersistentObject(BmData.Order(1), BmModel.OrderTypeId);
        // Written with the host's options, as the client's camelCase options would write it.
        saveBody = JsonSerializer.SerializeToUtf8Bytes(
            new
            {
                objectTypeId = BmModel.OrderTypeId.ToString(),
                id = order.Id,
                persistentObject = order,
            },
            options);

        var read = (PersistentObjectRequest)Deserialize_SaveBody();
        if (read.PersistentObject?.Attributes.Count != order.Attributes.Count)
            throw new InvalidOperationException("B9 did not read back the order it wrote.");
    }

    [GlobalCleanup]
    public void Cleanup() => host.DisposeAsync().AsTask().GetAwaiter().GetResult();

    // object: the request type is internal to Spark.
    [Benchmark]
    public object Deserialize_SaveBody() => JsonSerializer.Deserialize<PersistentObjectRequest>(saveBody, options)!;
}

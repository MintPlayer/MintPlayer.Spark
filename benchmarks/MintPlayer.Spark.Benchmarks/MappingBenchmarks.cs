using BenchmarkDotNet.Attributes;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B1 and B2 (plan M0): the PO ↔ entity mapping alone, through the host's own <see cref="IEntityMapper"/>, with no
/// HTTP, no database and no row security around it.
/// </summary>
[MemoryDiagnoser]
public class MappingBenchmarks
{
    private BmHost host = null!;
    private IServiceScope scope = null!;
    private IEntityMapper mapper = null!;
    private ISystemEntityMapper systemMapper = null!;
    private BmOrder[] page = null!;
    private PersistentObject orderPo = null!;

    [GlobalSetup]
    public void Setup()
    {
        host = BmHost.Start();
        scope = host.Factory.CreateScope();
        mapper = scope.ServiceProvider.GetRequiredService<IEntityMapper>();
        systemMapper = mapper.AsSystem();
        page = [.. Enumerable.Range(1, 50).Select(BmData.Order)];
        orderPo = systemMapper.ToPersistentObject(page[0], BmModel.OrderTypeId);
    }

    [GlobalCleanup]
    public void Cleanup()
    {
        scope.Dispose();
        host.DisposeAsync().AsTask().GetAwaiter().GetResult();
    }

    /// <summary>B1: one query page, 50 orders of 14 attributes each, scaffolded from the model and filled.</summary>
    [Benchmark]
    public int EntityToPo_Page50()
    {
        var count = 0;
        foreach (var order in page)
            count += systemMapper.ToPersistentObject(order, BmModel.OrderTypeId).Attributes.Count;
        return count;
    }

    /// <summary>B2: one save's PO → entity, with three AsDetail rows, an embedded object and a reference list.</summary>
    [Benchmark]
    public object PoToEntity() => mapper.ToEntity(orderPo);
}

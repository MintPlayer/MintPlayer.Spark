using System.Text.Json;
using BenchmarkDotNet.Attributes;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Benchmarks.Fixture;
using HttpJsonOptions = Microsoft.AspNetCore.Http.Json.JsonOptions;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B4 (plan M0): writing Spark's wire DTOs with the options the host's responses use (the HTTP JSON options, with
/// <c>SparkPresentation</c> installed). The page is the <see cref="QueryResult"/> the query endpoint itself returns,
/// produced by the server's own <see cref="IQueryExecutor"/>, so attribute values are CLR values, as on the way out of
/// a real request.
/// </summary>
[MemoryDiagnoser]
public class SerializationBenchmarks
{
    private BmHost host = null!;
    private JsonSerializerOptions options = null!;
    private QueryResult page = null!;
    private PersistentObject single = null!;

    [GlobalSetup]
    public void Setup()
    {
        host = BmHost.StartSeededAsync(BmData.RequestOrders).GetAwaiter().GetResult();
        options = host.Factory.GetService<IOptions<HttpJsonOptions>>().Value.SerializerOptions;
        using var scope = host.Factory.CreateScope();
        var query = scope.ServiceProvider.GetRequiredService<IQueryLoader>().GetQuery(BmModel.OrdersQueryId)!;
        page = scope.ServiceProvider.GetRequiredService<IQueryExecutor>().ExecuteQueryAsync(query).GetAwaiter().GetResult();
        if (page.Items.Count != BmData.RequestOrders)
            throw new InvalidOperationException($"B4 expects a full page of {BmData.RequestOrders} rows, got {page.Items.Count}.");
        var systemMapper = scope.ServiceProvider.GetRequiredService<IEntityMapper>().AsSystem();
        single = systemMapper.ToPersistentObject(BmData.Order(1), BmModel.OrderTypeId);
    }

    [GlobalCleanup]
    public void Cleanup() => host.DisposeAsync().AsTask().GetAwaiter().GetResult();

    // To a stream, as a response is written: through the serializer's pooled buffer, with no array of the whole output.

    [Benchmark]
    public void Serialize_Page50() => JsonSerializer.Serialize(Stream.Null, page, options);

    [Benchmark]
    public void Serialize_SinglePo() => JsonSerializer.Serialize(Stream.Null, single, options);
}

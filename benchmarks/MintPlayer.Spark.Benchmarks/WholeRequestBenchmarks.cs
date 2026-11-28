using System.Net.Http.Headers;
using System.Text.Json;
using BenchmarkDotNet.Attributes;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B5 (plan M0): whole requests through the in-process TestServer, on the in-memory database. This puts B1–B4 in
/// proportion: how much of a real request the mapping, the hooks and the serialization are.
/// <para>
/// The query and the load send the request <see cref="SparkClient"/> sends, through its public <c>SendAsync</c>, and read
/// the body as bytes. A browser parses the response itself, so <see cref="SparkClient"/>'s own deserialization is not
/// the server's cost and stays out of the number. The save goes through the client, because each save needs the new
/// etag from the PO it returns; parsing one PO is small next to a save.
/// </para>
/// <para>
/// Median, min and max are shown beside the mean. A busy machine slows a stretch of iterations several-fold (measured in
/// M0: 60 ms for 14 iterations, then 20 ms), which skews the mean; the median holds. Allocations do not depend on load
/// at all, so they are the second, deterministic signal.
/// </para>
/// </summary>
[MemoryDiagnoser]
[MedianColumn]
[MinColumn]
[MaxColumn]
public class WholeRequestBenchmarks
{
    private BmHost host = null!;
    private PersistentObject editable = null!;
    private byte[] queryBody = null!;
    private byte[] loadBody = null!;
    private int saves;

    [GlobalSetup]
    public void Setup()
    {
        host = BmHost.StartSeededAsync(BmData.RequestOrders).GetAwaiter().GetResult();
        editable = host.Client.GetPersistentObjectAsync(BmModel.OrderTypeId, BmData.OrderId(1)).GetAwaiter().GetResult()
            ?? throw new InvalidOperationException("The seeded order did not load.");

        // The bodies SparkClient.ExecuteQueryAsync and GetPersistentObjectAsync post (camelCase, as the client's options).
        queryBody = JsonSerializer.SerializeToUtf8Bytes(new
        {
            queryId = BmModel.OrdersQueryId.ToString(),
            skip = 0,
            take = 50,
        });
        loadBody = JsonSerializer.SerializeToUtf8Bytes(new
        {
            objectTypeId = BmModel.OrderTypeId.ToString(),
            id = BmData.OrderId(2),
        });

        // Fail here, not inside a measurement, if either request does not do what the benchmark claims.
        var page = QueryPage50().GetAwaiter().GetResult();
        var po = LoadPo().GetAwaiter().GetResult();
        if (page < 10_000 || po < 1_000)
            throw new InvalidOperationException($"Suspiciously small responses: query {page} bytes, load {po} bytes.");
    }

    [GlobalCleanup]
    public void Cleanup() => host.DisposeAsync().AsTask().GetAwaiter().GetResult();

    [Benchmark]
    public Task<int> QueryPage50() => PostAsync("/spark/queries/execute", queryBody);

    [Benchmark]
    public Task<int> LoadPo() => PostAsync("/spark/po/load", loadBody);

    /// <summary>A real write each time: the description changes, and the returned PO carries the new etag.</summary>
    [Benchmark]
    public async Task<PersistentObject> SavePo()
    {
        editable["Description"].Value = $"Edited {++saves}";
        editable = await host.Client.UpdatePersistentObjectAsync(editable);
        return editable;
    }

    private async Task<int> PostAsync(string url, byte[] body)
    {
        var content = new ByteArrayContent(body);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        using var response = await host.Client.SendAsync(HttpMethod.Post, url, content);
        response.EnsureSuccessStatusCode();
        var bytes = await response.Content.ReadAsByteArrayAsync();
        return bytes.Length;
    }
}

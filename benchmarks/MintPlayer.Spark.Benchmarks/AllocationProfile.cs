using System.Diagnostics.Tracing;
using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// <c>--alloc-profile [query|load|save] [N]</c>: which types a whole request allocates. It listens to the runtime's own
/// <c>GCAllocationTick</c> event, which fires about once per 100 KB allocated and names the type being allocated at that
/// moment, so a few thousand ticks attribute the allocations by type statistically. Types only, no stacks: it says what
/// to look for, and reading the code says where.
/// </summary>
internal static class AllocationProfile
{
    public static async Task<int> RunAsync(string[] args)
    {
        var scenario = args.Length > 1 ? args[1] : "query";
        var runs = args.Length > 2 ? int.Parse(args[2], CultureInfo.InvariantCulture) : 200;

        await using var host = await BmHost.StartSeededAsync(BmData.RequestOrders);
        var request = Scenario(host, scenario);

        for (var i = 0; i < 20; i++)
            await request();

        var before = GC.GetTotalAllocatedBytes(precise: true);
        using var listener = new AllocationTickListener();
        for (var i = 0; i < runs; i++)
            await request();
        listener.Stop();
        var allocated = GC.GetTotalAllocatedBytes(precise: true) - before;

        var total = listener.ByType.Values.Sum();
        Console.WriteLine($"{scenario}: {allocated / runs / 1024d:F1} KB per request over {runs} requests (all threads); {listener.Ticks} ticks.");
        Console.WriteLine();
        Console.WriteLine("| Type | Share | ≈ KB per request |");
        Console.WriteLine("|---|---:|---:|");
        foreach (var (type, bytes) in listener.ByType.OrderByDescending(pair => pair.Value).Take(30))
            Console.WriteLine($"| `{type}` | {100d * bytes / total:F1} % | {(double)bytes / total * allocated / runs / 1024:F1} |");
        return 0;
    }

    internal static Func<Task> Scenario(BmHost host, string scenario)
    {
        switch (scenario)
        {
            case "query":
                var queryBody = JsonSerializer.SerializeToUtf8Bytes(new { queryId = BmModel.OrdersQueryId.ToString(), skip = 0, take = 50 });
                return () => PostAsync(host, "/spark/queries/execute", queryBody);
            case "load":
                var loadBody = JsonSerializer.SerializeToUtf8Bytes(new { objectTypeId = BmModel.OrderTypeId.ToString(), id = BmData.OrderId(2) });
                return () => PostAsync(host, "/spark/po/load", loadBody);
            case "save":
                var editable = host.Client.GetPersistentObjectAsync(BmModel.OrderTypeId, BmData.OrderId(1)).GetAwaiter().GetResult()!;
                var saves = 0;
                return async () =>
                {
                    editable["Description"].Value = $"Edited {++saves}";
                    editable = await host.Client.UpdatePersistentObjectAsync(editable);
                };
            default:
                throw new ArgumentException($"Unknown scenario '{scenario}': query, load or save.");
        }
    }

    private static async Task PostAsync(BmHost host, string url, byte[] body)
    {
        var content = new ByteArrayContent(body);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        using var response = await host.Client.SendAsync(HttpMethod.Post, url, content);
        response.EnsureSuccessStatusCode();
        await response.Content.ReadAsByteArrayAsync();
    }

    private sealed class AllocationTickListener : EventListener
    {
        private const EventKeywords GcKeyword = (EventKeywords)0x1;
        private const int AllocationTickEventId = 10;
        private volatile bool stopped;

        public Dictionary<string, long> ByType { get; } = new(StringComparer.Ordinal);

        public int Ticks { get; private set; }

        public void Stop() => stopped = true;

        protected override void OnEventSourceCreated(EventSource eventSource)
        {
            if (eventSource.Name == "Microsoft-Windows-DotNETRuntime")
                EnableEvents(eventSource, EventLevel.Verbose, GcKeyword);
        }

        protected override void OnEventWritten(EventWrittenEventArgs eventData)
        {
            if (stopped || eventData.EventId != AllocationTickEventId || eventData.Payload is null)
                return;
            var names = eventData.PayloadNames!;
            var type = eventData.Payload[names.IndexOf("TypeName")] as string ?? "?";
            var amount = names.IndexOf("AllocationAmount64") is >= 0 and var at
                ? Convert.ToInt64(eventData.Payload[at], CultureInfo.InvariantCulture)
                : Convert.ToInt64(eventData.Payload[names.IndexOf("AllocationAmount")], CultureInfo.InvariantCulture);
            lock (ByType)
            {
                ByType[type] = ByType.GetValueOrDefault(type) + amount;
                Ticks++;
            }
        }
    }
}

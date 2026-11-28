using System.Diagnostics.Tracing;
using System.Globalization;
using Microsoft.Diagnostics.NETCore.Client;
using Microsoft.Diagnostics.Tracing;
using Microsoft.Diagnostics.Tracing.Etlx;
using Microsoft.Diagnostics.Tracing.Parsers;
using Microsoft.Diagnostics.Tracing.Parsers.Clr;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// <c>--trace-profile [query|load|save] [N] [alloc|cpu]</c>: where in Spark a whole request allocates or spends its CPU.
/// The process traces itself over EventPipe: <c>alloc</c> records the runtime's allocation ticks (one per ~100 KB, with
/// the stack and the type), <c>cpu</c> the sample profiler's thread samples (one per millisecond per thread). The method
/// rundown at the end names the frames. Each sample is charged to the first Spark frame on its stack (the method that
/// asked for the allocation or the time), and, inclusively, to every Spark frame on it.
/// </summary>
internal static class TraceProfile
{
    private const string RuntimeProvider = "Microsoft-Windows-DotNETRuntime";
    private const string SampleProvider = "Microsoft-DotNETCore-SampleProfiler";

    public static async Task<int> RunAsync(string[] args)
    {
        var scenario = args.Length > 1 ? args[1] : "query";
        var runs = args.Length > 2 ? int.Parse(args[2], CultureInfo.InvariantCulture) : 200;
        var mode = args.Length > 3 ? args[3] : "alloc";

        var trace = Path.Combine(Path.GetTempPath(), $"spark-bench-{scenario}-{mode}-{Environment.ProcessId}.nettrace");
        await using (var host = await BmHost.StartSeededAsync(BmData.RequestOrders))
        {
            var request = AllocationProfile.Scenario(host, scenario);
            for (var i = 0; i < 20; i++)
                await request();

            var providers = mode == "cpu"
                ? new[]
                {
                    new EventPipeProvider(SampleProvider, EventLevel.Informational),
                    new EventPipeProvider(RuntimeProvider, EventLevel.Informational, (long)(ClrTraceEventParser.Keywords.Jit | ClrTraceEventParser.Keywords.Loader)),
                }
                : new[]
                {
                    new EventPipeProvider(RuntimeProvider, EventLevel.Verbose, (long)(ClrTraceEventParser.Keywords.GC | ClrTraceEventParser.Keywords.Jit | ClrTraceEventParser.Keywords.Loader)),
                };

            var client = new DiagnosticsClient(Environment.ProcessId);
            using var session = client.StartEventPipeSession(providers, requestRundown: true, circularBufferMB: 1024);
            var copy = Task.Run(async () =>
            {
                await using var file = File.Create(trace);
                await session.EventStream.CopyToAsync(file);
            });

            for (var i = 0; i < runs; i++)
                await request();

            await session.StopAsync(CancellationToken.None);
            await copy;
        }

        Report(trace, scenario, runs, mode);
        return 0;
    }

    private static void Report(string trace, string scenario, int runs, string mode)
    {
        var etlx = TraceLog.CreateFromEventPipeDataFile(trace);
        using var log = new TraceLog(etlx);

        var first = new Dictionary<string, double>(StringComparer.Ordinal);
        var inclusive = new Dictionary<string, double>(StringComparer.Ordinal);
        var typeAtFirst = new Dictionary<string, double>(StringComparer.Ordinal);
        double total = 0;
        double outsideSpark = 0;

        foreach (var data in log.Events)
        {
            double weight;
            string? type = null;
            if (mode == "cpu")
            {
                if (data.ProviderName != SampleProvider)
                    continue;
                weight = 1;
            }
            else
            {
                if (data is not GCAllocationTickTraceData tick)
                    continue;
                weight = tick.AllocationAmount64;
                type = tick.TypeName;
            }

            var stack = data.CallStack();
            string? charged = null;
            var seen = new HashSet<string>(StringComparer.Ordinal);
            for (var frame = stack; frame is not null; frame = frame.Caller)
            {
                var method = frame.CodeAddress.FullMethodName;
                if (!IsSpark(method))
                    continue;
                charged ??= method;
                if (seen.Add(method))
                    inclusive[method] = inclusive.GetValueOrDefault(method) + weight;
            }

            // A CPU sample with no Spark frame is an idle or unrelated thread; an allocation without one is still counted.
            if (charged is null && mode == "cpu")
                continue;
            total += weight;
            if (charged is null)
            {
                outsideSpark += weight;
                continue;
            }
            first[charged] = first.GetValueOrDefault(charged) + weight;
            if (type is not null)
                typeAtFirst[$"{Shorten(type)} ← {charged}"] = typeAtFirst.GetValueOrDefault($"{Shorten(type)} ← {charged}") + weight;
        }

        var unit = mode == "cpu" ? "ms" : "KB";
        double PerRequest(double weight) => mode == "cpu" ? weight / runs : weight / 1024 / runs;

        Console.WriteLine($"{scenario} ({mode}): {PerRequest(total):F1} {unit} per request in samples over {runs} requests; "
            + $"{100 * outsideSpark / Math.Max(total, 1):F1} % with no Spark frame.");
        Table($"Charged to the first Spark frame ({unit} per request)", first, total, PerRequest);
        Table($"Inclusive: every Spark frame on the stack ({unit} per request)", inclusive, total, PerRequest);
        if (typeAtFirst.Count > 0)
            Table($"Type ← first Spark frame ({unit} per request)", typeAtFirst, total, PerRequest);
    }

    private static void Table(string title, Dictionary<string, double> rows, double total, Func<double, double> perRequest)
    {
        Console.WriteLine();
        Console.WriteLine($"### {title}");
        Console.WriteLine();
        Console.WriteLine("| Frame | Share | Per request |");
        Console.WriteLine("|---|---:|---:|");
        foreach (var (name, weight) in rows.OrderByDescending(pair => pair.Value).Take(30))
            Console.WriteLine($"| `{Shorten(name)}` | {100 * weight / total:F1} % | {perRequest(weight):F1} |");
    }

    private static bool IsSpark(string method)
        => method.StartsWith("MintPlayer.Spark.", StringComparison.Ordinal)
            && !method.StartsWith("MintPlayer.Spark.Benchmarks.", StringComparison.Ordinal);

    private static string Shorten(string name)
    {
        var parenthesis = name.IndexOf('(');
        var head = parenthesis > 0 ? name[..parenthesis] : name;
        return head.Length > 140 ? head[..140] + "…" : head;
    }
}

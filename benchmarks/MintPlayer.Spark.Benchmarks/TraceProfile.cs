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
/// <c>--trace-profile [query|load|save] [N] [alloc|cpu] [focus]</c>: where in Spark a whole request allocates or spends its CPU.
/// A focus (part of a frame's name) adds three tables for the samples charged to that frame: their leaf frames, the
/// Spark frame that called it, and, for <c>cpu</c>, the sampler's thread state.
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
        var focus = args.Length > 4 ? args[4] : null;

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

        Report(trace, scenario, runs, mode, focus);
        return 0;
    }

    /// <summary>
    /// <c>--trace-report &lt;file.nettrace&gt; [cpu|alloc] [focus]</c>: the same report for a trace another process wrote, as
    /// one cold-start child writes with <c>DOTNET_EnableEventPipe</c> (README, "Cold start"). Its samples are one run's.
    /// With <c>cpu</c>, it also groups the JIT's work by the compiled method's owner, which needs the runtime's JIT
    /// keyword (0x10) in the trace.
    /// </summary>
    public static int ReportFile(string[] args)
    {
        var trace = args[1];
        var mode = args.Length > 2 ? args[2] : "cpu";
        var focus = args.Length > 3 ? args[3] : null;
        Report(trace, Path.GetFileNameWithoutExtension(trace), 1, mode, focus);
        if (mode == "cpu")
            JitReport(trace);
        return 0;
    }

    /// <summary>
    /// The JIT's work by owner: each method's time from <c>MethodJittingStarted</c> to its <c>MethodLoadVerbose</c>, grouped
    /// by its declaring type's namespace (three segments for <c>MintPlayer.*</c>, two otherwise) and its optimization tier.
    /// A dynamic method (a compiled expression, an emitted accessor) is grouped by its name without digits, and once more
    /// by the first Spark frame on the stack that made the JIT compile it: the code that first called the delegate.
    /// </summary>
    private static void JitReport(string trace)
    {
        var started = new Dictionary<long, (double At, string? Caller)>();
        var groups = new Dictionary<string, (double Ms, int Methods)>(StringComparer.Ordinal);
        var tiers = new Dictionary<string, (double Ms, int Methods)>(StringComparer.Ordinal);
        var dynamicCallers = new Dictionary<string, (double Ms, int Methods)>(StringComparer.Ordinal);
        double total = 0;
        var methods = 0;

        var etlx = TraceLog.CreateFromEventPipeDataFile(trace);
        using (var log = new TraceLog(etlx))
        {
            foreach (var data in log.Events)
            {
                if (data is MethodJittingStartedTraceData jitting)
                {
                    string? caller = null;
                    for (var frame = jitting.CallStack(); frame is not null && caller is null; frame = frame.Caller)
                        if (IsSpark(frame.CodeAddress.FullMethodName))
                            caller = frame.CodeAddress.FullMethodName;
                    started[jitting.MethodID] = (jitting.TimeStampRelativeMSec, caller);
                    continue;
                }
                if (data is not MethodLoadUnloadVerboseTraceData loaded || !started.Remove(loaded.MethodID, out var start))
                    continue;
                var ms = loaded.TimeStampRelativeMSec - start.At;
                var tier = loaded.OptimizationTier.ToString();
                // ASCII only: a published exe writes in the console's code page, which mangles anything else when redirected.
                var group = $"{JitOwner(loaded.IsDynamic, loaded.MethodNamespace, loaded.MethodName)} / {tier}";
                groups[group] = (groups.GetValueOrDefault(group).Ms + ms, groups.GetValueOrDefault(group).Methods + 1);
                tiers[tier] = (tiers.GetValueOrDefault(tier).Ms + ms, tiers.GetValueOrDefault(tier).Methods + 1);
                if (loaded.IsDynamic)
                {
                    var by = start.Caller is null ? "(no Spark frame)" : Shorten(start.Caller);
                    dynamicCallers[by] = (dynamicCallers.GetValueOrDefault(by).Ms + ms, dynamicCallers.GetValueOrDefault(by).Methods + 1);
                }
                total += ms;
                methods++;
            }
        }

        Console.WriteLine();
        Console.WriteLine($"### JIT: {total:F1} ms for {methods} methods, start to load event (every thread)");
        foreach (var (title, rows) in new[] { ("By tier", tiers), ("By owner / tier", groups), ("Dynamic methods, by the first Spark frame that ran them", dynamicCallers) })
        {
            Console.WriteLine();
            Console.WriteLine($"#### {title}");
            Console.WriteLine();
            Console.WriteLine("| Owner | ms | Methods | Share |");
            Console.WriteLine("|---|---:|---:|---:|");
            foreach (var (name, (ms, count)) in rows.OrderByDescending(pair => pair.Value.Ms).Take(40))
                Console.WriteLine($"| `{name}` | {ms:F1} | {count} | {100 * ms / Math.Max(total, 1):F1} % |");
        }
    }

    private static string JitOwner(bool isDynamic, string typeName, string methodName)
    {
        if (isDynamic)
            return "dynamic: " + string.Concat(methodName.Where(c => !char.IsDigit(c)));
        var bracket = typeName.IndexOfAny(['[', '`']);
        var head = bracket > 0 ? typeName[..bracket] : typeName;
        var segments = head.Split('.');
        // System.Text.Json is its own owner (docs/stj_source_generation_PRD.md F4), not folded into System.Text.
        var ownSegments = head.StartsWith("MintPlayer.", StringComparison.Ordinal) || head.StartsWith("System.Text.Json", StringComparison.Ordinal) ? 3 : 2;
        var owner = string.Join('.', segments.Take(ownSegments));
        // A framework generic instantiated over a Spark type is compiled for Spark.
        return bracket > 0 && !head.StartsWith("MintPlayer.", StringComparison.Ordinal) && typeName.Contains("MintPlayer.Spark", StringComparison.Ordinal)
            ? owner + " <Spark type args>"
            : owner;
    }

    private static void Report(string trace, string scenario, int runs, string mode, string? focus)
    {
        var etlx = TraceLog.CreateFromEventPipeDataFile(trace);
        using var log = new TraceLog(etlx);

        var first = new Dictionary<string, double>(StringComparer.Ordinal);
        var inclusive = new Dictionary<string, double>(StringComparer.Ordinal);
        var typeAtFirst = new Dictionary<string, double>(StringComparer.Ordinal);
        // With a focus: the samples charged to a frame whose name contains it, by leaf frame and by the Spark frame that
        // called it, and (cpu) by the sampler's thread state.
        var focusLeaf = new Dictionary<string, double>(StringComparer.Ordinal);
        var focusCaller = new Dictionary<string, double>(StringComparer.Ordinal);
        var focusState = new Dictionary<string, double>(StringComparer.Ordinal);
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
            var callers = new List<string>(3);
            var seen = new HashSet<string>(StringComparer.Ordinal);
            for (var frame = stack; frame is not null; frame = frame.Caller)
            {
                var method = frame.CodeAddress.FullMethodName;
                if (!IsSpark(method))
                    continue;
                if (charged is not null && callers.Count < 3 && method != charged && !callers.Contains(method))
                    callers.Add(method);
                charged ??= method;
                if (seen.Add(method))
                    inclusive[method] = inclusive.GetValueOrDefault(method) + weight;
            }

            if (focus is not null && charged is not null && charged.Contains(focus, StringComparison.Ordinal))
            {
                var leaf = stack?.CodeAddress.FullMethodName ?? "?";
                focusLeaf[leaf] = focusLeaf.GetValueOrDefault(leaf) + weight;
                var chain = callers.Count == 0 ? "?" : string.Join(" ← ", callers.Select(Brief));
                focusCaller[chain] = focusCaller.GetValueOrDefault(chain) + weight;
                var state = mode == "cpu" ? data.PayloadByName("Type")?.ToString() ?? "?" : "-";
                focusState[state] = focusState.GetValueOrDefault(state) + weight;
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
        if (focus is not null)
        {
            Table($"Focus `{focus}`: leaf frame ({unit} per request)", focusLeaf, total, PerRequest);
            Table($"Focus `{focus}`: calling Spark frame ({unit} per request)", focusCaller, total, PerRequest);
            Table($"Focus `{focus}`: sample type, 1 external, 2 managed ({unit} per request)", focusState, total, PerRequest);
        }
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

    /// <summary><c>Class.Method</c>, without the namespace and the parameters.</summary>
    private static string Brief(string name)
    {
        var parenthesis = name.IndexOf('(');
        var parts = (parenthesis > 0 ? name[..parenthesis] : name).Split('.');
        return parts.Length >= 2 ? $"{parts[^2]}.{parts[^1]}" : parts[^1];
    }
}

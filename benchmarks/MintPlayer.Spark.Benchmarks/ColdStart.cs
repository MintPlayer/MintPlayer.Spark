using System.Diagnostics;
using System.Globalization;
using System.Runtime;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B6 (plan M0): cold start, which BenchmarkDotNet cannot measure because it warms everything up first. The parent
/// starts N fresh processes of this program in turn. Each child boots the host, seeds it, runs the first and a second
/// query, prints its phase timings and exits. The parent reports the median of each phase.
/// </summary>
internal static class ColdStart
{
    private const string Prefix = "COLDSTART ";

    private static readonly string[] Phases = ["process_to_main", "host_start", "seed", "first_serialize", "first_query", "second_query"];

    /// <summary>
    /// What each phase's line reports: its wall time, then, from <see cref="JitInfo"/>, the time the JIT spent compiling
    /// during it (every thread, the background tier-up included) and how many methods it compiled.
    /// </summary>
    private static readonly string[] Measures = ["ms", "jit_ms", "jit_methods"];

    public static async Task<int> RunParentAsync(string[] args)
    {
        var runs = args.Length > 1 ? int.Parse(args[1], CultureInfo.InvariantCulture) : 10;
        var samples = Phases.SelectMany(p => Measures.Select(m => Key(p, m))).ToDictionary(k => k, _ => new List<double>());

        for (var run = 1; run <= runs; run++)
        {
            var start = new ProcessStartInfo(Environment.ProcessPath!, "--cold-start-child")
            {
                RedirectStandardOutput = true,
                UseShellExecute = false,
            };
            using var child = Process.Start(start)!;
            var output = await child.StandardOutput.ReadToEndAsync();
            await child.WaitForExitAsync();
            if (child.ExitCode != 0)
            {
                Console.Error.WriteLine($"Run {run} failed with exit code {child.ExitCode}:{Environment.NewLine}{output}");
                return child.ExitCode;
            }

            foreach (var line in output.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
            {
                if (!line.StartsWith(Prefix, StringComparison.Ordinal))
                    continue;
                var parts = line[Prefix.Length..].Split('=');
                samples[parts[0]].Add(double.Parse(parts[1], CultureInfo.InvariantCulture));
            }
            Console.WriteLine($"run {run}/{runs}: {string.Join(", ", Phases.Select(p => $"{p}={samples[Key(p, "ms")][^1]:F0} ms (jit {samples[Key(p, "jit_ms")][^1]:F0} ms)"))}");
        }

        Console.WriteLine();
        Console.WriteLine($"| Phase (median of {runs} fresh processes) | Median (ms) | Min (ms) | Max (ms) | JIT median (ms) | Methods JIT-compiled |");
        Console.WriteLine("|---|---:|---:|---:|---:|---:|");
        foreach (var phase in Phases)
        {
            var values = samples[Key(phase, "ms")].Order().ToArray();
            Console.WriteLine($"| {phase} | {Median(values):F0} | {values[0]:F0} | {values[^1]:F0} | "
                + $"{Median(samples[Key(phase, "jit_ms")].Order().ToArray()):F0} | {Median(samples[Key(phase, "jit_methods")].Order().ToArray()):F0} |");
        }
        return 0;
    }

    private static string Key(string phase, string measure) => measure == "ms" ? phase : $"{phase}.{measure}";

    private static double Median(double[] sorted)
    {
        var middle = sorted.Length / 2;
        return sorted.Length % 2 == 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    }

    public static async Task<int> RunChildAsync()
    {
        var processToMain = DateTime.Now - Process.GetCurrentProcess().StartTime;
        var jit = JitMark.Now();
        Print("process_to_main", processToMain, jit - JitMark.Zero);

        var clock = Stopwatch.StartNew();
        await using var host = BmHost.Start();
        jit = Report("host_start", clock.Elapsed, jit);

        clock.Restart();
        await host.SeedAsync(orders: 50);
        jit = Report("seed", clock.Elapsed, jit);

        // first_serialize (docs/stj_source_generation_PRD.md F4): System.Text.Json's first use of Spark's wire graph,
        // writing an order and reading it back with the host's options. The order is mapped before the clock starts.
        // This moves that first use out of first_query, so first_query is not comparable with #701's numbers.
        var order = BmModelOrder(host);
        var json = host.JsonOptions;
        jit = JitMark.Now();
        clock.Restart();
        var written = System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(order, json);
        var read = System.Text.Json.JsonSerializer.Deserialize<PersistentObject>(written, json);
        jit = Report("first_serialize", clock.Elapsed, jit);
        if (read?.Attributes.Count != order.Attributes.Count)
        {
            Console.Error.WriteLine("The first serialize did not read back the order it wrote.");
            return 1;
        }

        clock.Restart();
        var first = await host.Client.ExecuteQueryAsync(BmModel.OrdersQueryId, take: 50);
        jit = Report("first_query", clock.Elapsed, jit);

        clock.Restart();
        var second = await host.Client.ExecuteQueryAsync(BmModel.OrdersQueryId, take: 50);
        Report("second_query", clock.Elapsed, jit);

        if (first.Items.Count() != 50 || second.Items.Count() != 50)
        {
            Console.Error.WriteLine($"Expected 50 rows, got {first.Items.Count()} and {second.Items.Count()}.");
            return 1;
        }
        return 0;
    }

    private static PersistentObject BmModelOrder(BmHost host)
    {
        using var scope = host.Factory.CreateScope();
        return scope.ServiceProvider.GetRequiredService<IEntityMapper>().AsSystem().ToPersistentObject(BmData.Order(1), BmModel.OrderTypeId);
    }

    /// <summary>Prints a phase's wall time and the JIT's work since <paramref name="since"/>; returns the new mark.</summary>
    private static JitMark Report(string phase, TimeSpan elapsed, JitMark since)
    {
        var now = JitMark.Now();
        Print(phase, elapsed, now - since);
        return now;
    }

    private static void Print(string phase, TimeSpan elapsed, JitMark jit)
    {
        Console.WriteLine($"{Prefix}{Key(phase, "ms")}={elapsed.TotalMilliseconds.ToString("F1", CultureInfo.InvariantCulture)}");
        Console.WriteLine($"{Prefix}{Key(phase, "jit_ms")}={jit.Time.TotalMilliseconds.ToString("F1", CultureInfo.InvariantCulture)}");
        Console.WriteLine($"{Prefix}{Key(phase, "jit_methods")}={jit.Methods.ToString(CultureInfo.InvariantCulture)}");
    }

    private readonly record struct JitMark(TimeSpan Time, long Methods)
    {
        public static JitMark Zero => default;

        public static JitMark Now() => new(JitInfo.GetCompilationTime(), JitInfo.GetCompiledMethodCount());

        public static JitMark operator -(JitMark later, JitMark earlier) => new(later.Time - earlier.Time, later.Methods - earlier.Methods);
    }
}

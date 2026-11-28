using System.Diagnostics;
using System.Globalization;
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

    private static readonly string[] Phases = ["process_to_main", "host_start", "seed", "first_query", "second_query"];

    public static async Task<int> RunParentAsync(string[] args)
    {
        var runs = args.Length > 1 ? int.Parse(args[1], CultureInfo.InvariantCulture) : 10;
        var samples = Phases.ToDictionary(p => p, _ => new List<double>());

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
            Console.WriteLine($"run {run}/{runs}: {string.Join(", ", Phases.Select(p => $"{p}={samples[p][^1]:F0} ms"))}");
        }

        Console.WriteLine();
        Console.WriteLine($"| Phase (median of {runs} fresh processes) | Median (ms) | Min (ms) | Max (ms) |");
        Console.WriteLine("|---|---:|---:|---:|");
        foreach (var phase in Phases)
        {
            var values = samples[phase].Order().ToArray();
            var middle = values.Length / 2;
            var median = values.Length % 2 == 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
            Console.WriteLine($"| {phase} | {median:F0} | {values[0]:F0} | {values[^1]:F0} |");
        }
        return 0;
    }

    public static async Task<int> RunChildAsync()
    {
        var processToMain = DateTime.Now - Process.GetCurrentProcess().StartTime;

        var clock = Stopwatch.StartNew();
        await using var host = BmHost.Start();
        var hostStart = clock.Elapsed;

        clock.Restart();
        await host.SeedAsync(orders: 50);
        var seed = clock.Elapsed;

        clock.Restart();
        var first = await host.Client.ExecuteQueryAsync(BmModel.OrdersQueryId, take: 50);
        var firstQuery = clock.Elapsed;

        clock.Restart();
        var second = await host.Client.ExecuteQueryAsync(BmModel.OrdersQueryId, take: 50);
        var secondQuery = clock.Elapsed;

        if (first.Items.Count() != 50 || second.Items.Count() != 50)
        {
            Console.Error.WriteLine($"Expected 50 rows, got {first.Items.Count()} and {second.Items.Count()}.");
            return 1;
        }

        Report("process_to_main", processToMain);
        Report("host_start", hostStart);
        Report("seed", seed);
        Report("first_query", firstQuery);
        Report("second_query", secondQuery);
        return 0;
    }

    private static void Report(string phase, TimeSpan elapsed)
        => Console.WriteLine($"{Prefix}{phase}={elapsed.TotalMilliseconds.ToString("F1", CultureInfo.InvariantCulture)}");
}

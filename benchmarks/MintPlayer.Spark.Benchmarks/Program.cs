using BenchmarkDotNet.Running;
using MintPlayer.Spark.Benchmarks;

// B6 has its own runner: BenchmarkDotNet warms everything up, which is exactly what a cold start must not do.
if (args is ["--cold-start", ..])
    return await ColdStart.RunParentAsync(args);
if (args is ["--cold-start-child"])
    return await ColdStart.RunChildAsync();
if (args is ["--alloc-profile", ..])
    return await AllocationProfile.RunAsync(args);
if (args is ["--trace-profile", ..])
    return await TraceProfile.RunAsync(args);
if (args is ["--trace-report", _, ..])
    return TraceProfile.ReportFile(args);
if (args is ["--payload-size"])
    return await PayloadSize.RunAsync();
// Spark's own commands for the fixture (--spark-synchronize-model writes App_Data/Model).
if (args.Any(arg => arg.StartsWith("--spark-", StringComparison.Ordinal)))
    return await MintPlayer.Spark.Benchmarks.Fixture.BmModelCommand.RunAsync(args);

BenchmarkSwitcher.FromAssembly(typeof(MappingBenchmarks).Assembly).Run(args);
return 0;

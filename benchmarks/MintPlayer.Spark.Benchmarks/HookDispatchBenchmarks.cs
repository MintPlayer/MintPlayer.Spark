using System.Reflection;
using BenchmarkDotNet.Attributes;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B3 (plan M0): what one actions-class hook call costs, the way Spark makes it today against a direct call through the
/// typed interface. The reflective arm copies the production pattern: the <see cref="MethodInfo"/> fetched from
/// <see cref="ReflectionCache"/> by (actions type, name), <c>Invoke</c> with <c>DoNotWrapExceptions</c>, then the
/// result read through <c>GetCompletedTaskResult</c> (<c>DatabaseAccess.GetCachedActionMethod</c>, <c>RowSecurity</c>).
/// 50 calls = one query page of the per-row <c>IsAllowedAsync</c> check.
/// </summary>
[MemoryDiagnoser]
public class HookDispatchBenchmarks
{
    private const BindingFlags HookInvoke = BindingFlags.DoNotWrapExceptions;

    private BmHost host = null!;
    private IServiceScope scope = null!;
    private object actions = null!;
    private BmOrder[] rows = null!;

    [GlobalSetup]
    public void Setup()
    {
        host = BmHost.Start();
        scope = host.Factory.CreateScope();
        actions = scope.ServiceProvider.GetRequiredService<BmOrderActions>();
        rows = [.. Enumerable.Range(1, 50).Select(BmData.Order)];
    }

    [GlobalCleanup]
    public void Cleanup()
    {
        scope.Dispose();
        host.DisposeAsync().AsTask().GetAwaiter().GetResult();
    }

    [Benchmark(Baseline = true)]
    public async Task<int> Reflective_IsAllowed_x50()
    {
        var allowed = 0;
        foreach (var row in rows)
        {
            var method = ReflectionCache.GetOrAdd<(string Op, Type Actions, string Method), MethodInfo>(
                ("Benchmarks.ActionsMethod", actions.GetType(), "IsAllowedAsync"),
                static k => k.Actions.GetMethod(k.Method)!);
            var task = (Task)method.Invoke(actions, HookInvoke, binder: null, parameters: ["Read", row], culture: null)!;
            await task;
            if (task.GetCompletedTaskResult() is true)
                allowed++;
        }
        return allowed;
    }

    [Benchmark]
    public async Task<int> Direct_IsAllowed_x50()
    {
        var typed = (IPersistentObjectActions<BmOrder>)actions;
        var allowed = 0;
        foreach (var row in rows)
        {
            if (await typed.IsAllowedAsync("Read", row))
                allowed++;
        }
        return allowed;
    }
}

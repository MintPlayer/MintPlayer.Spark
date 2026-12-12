using System.Collections.Concurrent;
using System.Reflection;
using BenchmarkDotNet.Attributes;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B8 (#701, after M1): one <see cref="ReflectedTypeExtensions.GetCachedProperty"/> hit, which the mapper, the breadcrumb
/// renderers and the id helpers make per attribute per row. M1's CPU trace charged 15 % of a query to it. The floor is
/// a plain <see cref="ConcurrentDictionary{TKey,TValue}"/> on the same (type, name) key. The names are fresh copies,
/// as the model's names are: equal to the property names, never the same instances.
/// </summary>
[MemoryDiagnoser]
public class ReflectionCacheBenchmarks
{
    private const BindingFlags PublicInstance = BindingFlags.Public | BindingFlags.Instance;

    private static readonly ConcurrentDictionary<(Type, string), PropertyInfo?> Plain = new();

    private string[] names = null!;

    [GlobalSetup]
    public void Setup()
    {
        names = [.. typeof(BmOrder).GetProperties(PublicInstance).Select(p => new string(p.Name.AsSpan()))];
        foreach (var name in names)
        {
            typeof(BmOrder).GetCachedProperty(name);
            Plain.GetOrAdd((typeof(BmOrder), name), static key => key.Item1.GetProperty(key.Item2, PublicInstance));
        }
    }

    [Benchmark(Baseline = true)]
    public int PlainDictionary()
    {
        var found = 0;
        foreach (var name in names)
        {
            if (Plain.TryGetValue((typeof(BmOrder), name), out var property) && property is not null)
                found++;
        }
        return found;
    }

    [Benchmark]
    public int GetCachedProperty()
    {
        var found = 0;
        foreach (var name in names)
        {
            if (typeof(BmOrder).GetCachedProperty(name) is not null)
                found++;
        }
        return found;
    }
}

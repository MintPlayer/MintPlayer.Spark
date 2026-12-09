using System.Collections.Concurrent;
using System.Reflection;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Projection;

/// <summary>An owner's source types: the entity type of its model that a collection holds.</summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class OwnerSources
{
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly ISparkStore store;

    private readonly ConcurrentDictionary<string, Type?> byCollection = new(StringComparer.OrdinalIgnoreCase);

    public Type? Resolve(string collection) => byCollection.GetOrAdd(collection, name =>
    {
        foreach (var definition in modelLoader.GetEntityTypes())
        {
            // A copy is never a source: a module shares only what it owns, not what it copies from another.
            if (ResolveClrType(definition.ClrType) is { } type
                && type.GetCustomAttribute<MintPlayer.Spark.Replication.Abstractions.ReplicatedAttribute>(inherit: false) is null
                && string.Equals(store.GetCollectionName(type), name, StringComparison.OrdinalIgnoreCase))
                return type;
        }
        return null;
    });

    public string CollectionOf(Type type) => store.GetCollectionName(type);

    private static Type? ResolveClrType(string? clrType)
    {
        if (string.IsNullOrEmpty(clrType))
            return null;
        if (Type.GetType(clrType) is { } direct)
            return direct;
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            if (assembly.GetType(clrType) is { } found)
                return found;
        }
        return null;
    }
}

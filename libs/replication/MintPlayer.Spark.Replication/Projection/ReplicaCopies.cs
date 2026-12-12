using System.Reflection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Replication.Abstractions;
using MintPlayer.Spark.Replication.Registry;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Projection;

/// <summary>A copy this module keeps (D10): its type, the module that owns the data, the collection and the projection.</summary>
internal sealed record ReplicaCopy(Type Type, string SourceModule, string Collection, IReadOnlyList<ReplicaMember> Members)
{
    public ReplicaMember? BySource(string source)
        => Members.FirstOrDefault(m => string.Equals(m.Source, source, StringComparison.Ordinal));

    public ReplicaMember? ByCopy(string copy)
        => Members.FirstOrDefault(m => string.Equals(m.Property.Name, copy, StringComparison.Ordinal));

    public RegisteredFeed ToFeed() => new()
    {
        SourceModule = SourceModule,
        Collection = Collection,
        Members = Members.Select(m => new RegisteredMember(m.Property.Name, m.Source)).ToList(),
    };
}

/// <summary>A member of a copy and the source property it holds.</summary>
internal sealed record ReplicaMember(PropertyInfo Property, string Source);

/// <summary>The <c>[Replicated]</c> copies of this module, found once in <see cref="SparkReplicationOptions.AssembliesToScan"/>.</summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class ReplicaCopies
{
    [Inject] private readonly IOptions<SparkReplicationOptions> options;
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IModelLoader modelLoader;

    private IReadOnlyList<ReplicaCopy>? all;

    /// <summary>
    /// The copies this module keeps: <c>[Replicated]</c> types of its model, from another module. A scanned assembly may
    /// hold other modules' copies too (a shared library, a test assembly hosting two modules): those are not this
    /// module's to register.
    /// </summary>
    public IReadOnlyList<ReplicaCopy> All => all ??= Scan(options.Value, store)
        .Where(c => !string.Equals(c.SourceModule, options.Value.ModuleName, StringComparison.OrdinalIgnoreCase)
            && modelLoader.GetEntityTypes().Any(d => d.ClrType == c.Type.FullName))
        .ToList();

    public ReplicaCopy? For(Type type) => All.FirstOrDefault(c => c.Type == type);

    public ReplicaCopy? For(string sourceModule, string collection)
        => All.FirstOrDefault(c => string.Equals(c.SourceModule, sourceModule, StringComparison.OrdinalIgnoreCase)
            && string.Equals(c.Collection, collection, StringComparison.OrdinalIgnoreCase));

    private static IReadOnlyList<ReplicaCopy> Scan(SparkReplicationOptions options, ISparkStore store)
    {
        Assembly[] assemblies = options.AssembliesToScan is { Length: > 0 } configured
            ? configured
            : Assembly.GetEntryAssembly() is { } entry ? [entry] : [];

        var copies = new List<ReplicaCopy>();
        foreach (var type in assemblies.Distinct().SelectMany(SafeTypes))
        {
            if (type.GetCustomAttribute<ReplicatedAttribute>(inherit: false) is not { } attribute)
                continue;

            var collection = store.GetCollectionName(type);
            if (attribute.SourceCollection is { } source && !string.Equals(source, collection, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException(
                    $"[Replicated] {type.FullName} names source collection '{source}', but the type's own collection is '{collection}'. "
                    + "A copy lives in the source collection (the owner writes into the collection of that name): name the class after the source type, "
                    + "or leave SourceCollection out.");

            var members = type.GetSparkWritableProperties()
                .Select(p => new ReplicaMember(p, p.GetCustomAttribute<ReplicatedFromAttribute>()?.SourceProperty ?? p.Name))
                .ToList();
            var duplicate = members.GroupBy(m => m.Source, StringComparer.Ordinal).FirstOrDefault(g => g.Count() > 1);
            if (duplicate is not null)
                throw new InvalidOperationException(
                    $"[Replicated] {type.FullName} maps several members to source property '{duplicate.Key}'.");

            copies.Add(new ReplicaCopy(type, attribute.SourceModule, collection, members));
        }
        return copies;
    }

    private static IEnumerable<Type> SafeTypes(Assembly assembly)
    {
        try { return assembly.GetTypes(); }
        catch (ReflectionTypeLoadException ex) { return ex.Types.OfType<Type>(); }
    }
}

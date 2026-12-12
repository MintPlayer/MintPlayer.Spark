using System.Text.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Projection;

/// <summary>
/// Values on the wire between modules (D5, D16): each attribute in the form the browser sends and receives it
/// (<see cref="IEntityMapper.PopulateAttributeValues(PersistentObject, object, Abstractions.Breadcrumb.BreadcrumbResult?)"/>:
/// an enum by name, a colour as <c>#RRGGBB</c>, a reference as its id), as JSON text. The owner applies a write-back
/// through its save pipeline as it would a browser's edit, and the consumer through the same conversions. Two stores
/// never exchange their own serialization.
/// </summary>
[Register(ServiceLifetime.Scoped)]
internal sealed partial class ReplicaValues
{
    [Inject] private readonly IEntityMapper entityMapper;
    [Inject] private readonly IModelLoader modelLoader;

    /// <summary>The values of <paramref name="properties"/> of <paramref name="entity"/>, keyed by property name.</summary>
    public Dictionary<string, string> Read(object entity, IReadOnlyCollection<string> properties)
    {
        if (properties.Count == 0)
            return [];
        var po = Scaffold(entity.GetType(), properties);
        entityMapper.PopulateAttributeValues(po, entity);
        return po.Attributes.ToDictionary(a => a.Name, a => JsonSerializer.Serialize(a.Value), StringComparer.Ordinal);
    }

    /// <summary>Writes <paramref name="values"/> (property name → JSON text) into <paramref name="entity"/>.</summary>
    public async Task WriteAsync(object entity, IReadOnlyDictionary<string, string> values, ISparkSession session, CancellationToken cancellationToken)
    {
        if (values.Count == 0)
            return;
        var po = Scaffold(entity.GetType(), values.Keys.ToList());
        foreach (var attribute in po.Attributes)
        {
            using var document = JsonDocument.Parse(values[attribute.Name]);
            attribute.Value = document.RootElement.Clone();
            attribute.IsValueChanged = true;
        }
        await entityMapper.PopulateObjectValuesAsync(po, entity, session, cancellationToken);
    }

    /// <summary>
    /// An object with one attribute per name: the model's own attributes when the type is in the model (their data
    /// types decide the conversions), otherwise plain ones.
    /// </summary>
    private PersistentObject Scaffold(Type type, IReadOnlyCollection<string> names)
    {
        var wanted = new HashSet<string>(names, StringComparer.Ordinal);
        var definition = modelLoader.GetEntityTypeByClrType(type.FullName ?? type.Name);
        var attributes = new List<PersistentObjectAttribute>();
        if (definition is not null)
        {
            var scaffold = entityMapper.AsSystem().GetPersistentObject(definition.Id);
            attributes.AddRange(scaffold.Attributes.Where(a => wanted.Remove(a.Name)));
        }
        foreach (var name in wanted)
        {
            if (type.GetCachedProperty(name) is not { CanRead: true })
                throw new InvalidOperationException($"{type.FullName} has no property '{name}'.");
            attributes.Add(new PersistentObjectAttribute { Name = name });
        }

        return new PersistentObject
        {
            Name = definition?.Name ?? type.Name,
            ObjectTypeId = definition?.Id ?? Guid.Empty,
            Attributes = attributes,
        };
    }
}

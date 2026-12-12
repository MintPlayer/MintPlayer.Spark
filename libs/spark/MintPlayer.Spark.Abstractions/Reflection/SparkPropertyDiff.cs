using System.Reflection;
using System.Text.Json;

namespace MintPlayer.Spark.Abstractions.Reflection;

/// <summary>
/// Which properties differ between two versions of an entity (#766 D6). History records them as
/// <see cref="Interceptors.SparkFacts.ChangedAttributes"/>, and Replication sends them as a delta. One comparison for
/// both, so an audit and a replica never disagree on what a save changed.
/// </summary>
/// <remarks>
/// Values are compared by their JSON form (System.Text.Json): a list or a value object compares by content, not by
/// reference, and a reference compares by its id. A <see langword="null"/> <c>before</c> (a create) counts every property
/// whose value is not <see langword="null"/> as changed.
/// </remarks>
public static class SparkPropertyDiff
{
    /// <summary>The names of <paramref name="properties"/> whose value differs between <paramref name="before"/> and <paramref name="after"/>.</summary>
    public static IReadOnlyList<string> Changed(IEnumerable<PropertyInfo> properties, object? before, object after)
    {
        ArgumentNullException.ThrowIfNull(properties);
        ArgumentNullException.ThrowIfNull(after);

        var changed = new List<string>();
        foreach (var property in properties)
        {
            var now = Serialize(AccessorCache.GetGetter(property)(after));
            var was = before is null ? "null" : Serialize(AccessorCache.GetGetter(property)(before));
            if (!string.Equals(now, was, StringComparison.Ordinal))
                changed.Add(property.Name);
        }
        return changed;
    }

    /// <summary>The JSON form a value is compared by.</summary>
    public static string Serialize(object? value) => JsonSerializer.Serialize(value);
}

using System.Collections;
using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Mercator.Cad;
using Mercator.Cad.Entities;
using Mercator.Cad.Math;
using Mercator.Cad.Objects;
using Mercator.Cad.Tables;

namespace Mercator.Tests.Acad;

/// <summary>
/// A drawing reduced to what a round trip must keep (spike S4 and the conformance check, docs/mercator_PRD.md §5.1 and
/// D9): every entity, table entry and object, keyed by where it lives, as sorted <c>member=value</c> lines read by
/// reflection over the public fields and properties of our library's C# build, so every type is covered without code
/// per type. Handles, owners and reactors are left out (a writer may renumber them); a reference to a named object (a
/// layer, a linetype, a block) is its name; coordinates are rounded to a micrometre; binary data is its length and hash.
/// </summary>
internal static partial class CadFingerprint
{
    private const int MaxDepth = 6;

    private static readonly HashSet<string> Skipped =
    [
        "handle", "owner", "document", "reactors", "xDictionary",
    ];

    public static SortedDictionary<string, List<string>> Of(CadDocument doc)
    {
        var items = new SortedDictionary<string, List<string>>(StringComparer.Ordinal);
        if (doc.modelSpace() is { } model) Entities(items, "Model", model.entities);
        foreach (var layout in doc.layouts().Where(l => l.associatedBlock is not null && l.name != "Model"))
            Entities(items, $"Layout {layout.name}", layout.associatedBlock!.entities);
        foreach (var block in doc.blockRecords.entries().Where(b => !b.name.StartsWith('*')))
            Entities(items, $"Block {block.name}", block.entities);

        Table(items, "Layer", doc.layers);
        Table(items, "LineType", doc.lineTypes);
        Table(items, "TextStyle", doc.textStyles);
        Table(items, "DimensionStyle", doc.dimensionStyles);
        Table(items, "AppId", doc.appIds);
        Table(items, "UCS", doc.ucss);
        Table(items, "View", doc.views);
        Table(items, "VPort", doc.vports);
        foreach (var block in doc.blockRecords.entries().Where(b => !b.name.StartsWith('*')))
            Item(items, $"table/BlockRecord/{block.name}", block);

        foreach (var layout in doc.layouts()) Item(items, $"object/Layout/{layout.name}", layout);
        foreach (var group in doc.groups()) Item(items, $"object/Group/{group.name}", group);
        foreach (var image in doc.imageDefinitions()) Item(items, $"object/ImageDefinition/{image.fileName}", image);
        foreach (var style in doc.mLineStyles()) Item(items, $"object/MLineStyle/{style.name}", style);
        foreach (var style in doc.mLeaderStyles()) Item(items, $"object/MLeaderStyle/{style.name}", style);
        // The root dictionary's own entries that an application adds; the ACAD_ dictionaries are compared through the
        // objects above.
        if (doc.rootDictionary is { } root)
        {
            foreach (var entry in root.entries().OfType<XRecord>()) Item(items, $"object/XRecord/{entry.name}", entry);
            foreach (var dictionary in root.entries().OfType<CadDictionary>()
                .Where(d => !d.name.StartsWith("ACAD_", StringComparison.Ordinal)))
                Item(items, $"object/Dictionary/{dictionary.name}", dictionary);
        }
        return items;
    }

    /// <summary>
    /// The keys and member paths in which <paramref name="after"/> differs from <paramref name="before"/>, and the
    /// differing lines themselves (<c>- key: line</c> before, <c>+ key: line</c> after) for reading a gap.
    /// </summary>
    public static (List<string> Lost, List<string> Changed, int Added, List<string> Details) Diff(
        SortedDictionary<string, List<string>> before, SortedDictionary<string, List<string>> after)
    {
        var lost = new List<string>();
        var changed = new SortedSet<string>(StringComparer.Ordinal);
        var details = new List<string>();
        foreach (var (key, lines) in before)
        {
            if (!after.TryGetValue(key, out var other))
            {
                lost.Add(Generalize(key));
                details.Add($"- {key}");
                continue;
            }
            var was = lines.ToHashSet(StringComparer.Ordinal);
            var now = other.ToHashSet(StringComparer.Ordinal);
            foreach (var line in was.Except(now))
            {
                changed.Add($"{Kind(key)}.{Generalize(line[..Math.Max(0, line.IndexOf('='))])}");
                details.Add($"- {key}: {line}");
            }
            foreach (var line in now.Except(was))
            {
                changed.Add($"{Kind(key)}.{Generalize(line[..Math.Max(0, line.IndexOf('='))])}");
                details.Add($"+ {key}: {line}");
            }
        }
        details.AddRange(after.Keys.Where(k => !before.ContainsKey(k)).Select(k => $"+ {k}"));
        return (lost.Distinct().ToList(), changed.ToList(), after.Keys.Count(k => !before.ContainsKey(k)), details);
    }

    private static void Entities(SortedDictionary<string, List<string>> items, string owner, IEnumerable<Entity> entities)
    {
        var counts = new Dictionary<string, int>();
        foreach (var entity in entities)
        {
            var type = entity.GetType().Name;
            counts[type] = counts.GetValueOrDefault(type) + 1;
            Item(items, $"entity/{type}/{owner}/{counts[type]}", entity);
        }
    }

    private static void Table<T>(SortedDictionary<string, List<string>> items, string kind, Table<T> table) where T : TableEntry
    {
        foreach (var entry in table.entries()) Item(items, $"table/{kind}/{entry.name}", entry);
    }

    private static void Item(SortedDictionary<string, List<string>> items, string key, CadObject value)
    {
        var lines = new List<string>();
        Describe(value, "", 0, lines, new HashSet<object>(ReferenceEqualityComparer.Instance), owned: true);
        if (value.xDictionary is { } xdictionary)
            Describe(xdictionary, "xDictionary", 1, lines, new HashSet<object>(ReferenceEqualityComparer.Instance), owned: true);
        lines.Sort(StringComparer.Ordinal);
        items[key] = lines;
    }

    private static void Describe(object? value, string path, int depth, List<string> lines, HashSet<object> visited, bool owned)
    {
        switch (value)
        {
            case null:
                lines.Add($"{path}=null");
                return;
            case string text:
                lines.Add($"{path}={AnonymousName().Replace(text, "*$1")}");
                return;
            case double number:
                lines.Add($"{path}={Number(number)}");
                return;
            case float number:
                lines.Add($"{path}={Number(number)}");
                return;
            case bool or Enum or byte or sbyte or short or ushort or int or uint or long or ulong or char:
                lines.Add($"{path}={Convert.ToString(value, CultureInfo.InvariantCulture)}");
                return;
            case byte[] bytes:
                lines.Add($"{path}=x{bytes.Length}:{Convert.ToHexString(SHA256.HashData(bytes))[..16]}");
                return;
            case Color or Transparency or ExtendedDataRecord:
                lines.Add($"{path}={value}");
                return;
            case XY xy:
                lines.Add($"{path}=({Number(xy.x)}, {Number(xy.y)})");
                return;
            case XYZ xyz:
                lines.Add($"{path}=({Number(xyz.x)}, {Number(xyz.y)}, {Number(xyz.z)})");
                return;
        }

        // A reference to another object is its name: the layer, linetype, style or block, not its contents.
        if (value is CadObject reference && !owned)
        {
            var name = reference switch
            {
                TableEntry entry => entry.name,
                NonGraphicalObject named when named.name.Length > 0 => named.name,
                _ => reference.GetType().Name,
            };
            lines.Add($"{path}=@{AnonymousName().Replace(name, "*$1")}");
            return;
        }
        var type = value.GetType();
        if (!type.IsValueType && !visited.Add(value)) return;
        if (depth > MaxDepth)
        {
            lines.Add($"{path}=…");
            return;
        }

        switch (value)
        {
            case ExtendedData data:
                for (var i = 0; i < data.records.Count; i++)
                    Describe(data.records[i], $"{path}[{data.appId.name}][{i}]", depth + 1, lines, visited, owned: false);
                return;
            case CadDictionary dictionary:
                foreach (var (key, entry) in dictionary.byName)
                    Describe(entry.value, $"{path}/{entry.key}", depth + 1, lines, visited, owned: true);
                return;
            case IDictionary map:
                foreach (DictionaryEntry entry in map)
                    Describe(entry.Value, $"{path}[{entry.Key}]", depth + 1, lines, visited, owned: false);
                return;
            case IEnumerable sequence:
                var index = 0;
                // The items of a collection on an object are its own (vertices, attributes, boundary paths).
                foreach (var item in sequence)
                    Describe(item, $"{path}[{index++}]", depth + 1, lines, visited, owned: true);
                lines.Add($"{path}.Count={index}");
                return;
        }

        foreach (var (name, read) in Members(type))
        {
            object? memberValue;
            try
            {
                memberValue = read(value);
            }
            catch (Exception exception) when (exception is TargetInvocationException or InvalidOperationException)
            {
                memberValue = $"!{(exception.InnerException ?? exception).GetType().Name}";
            }
            // A member holding a CadObject refers to it, except the collections an object owns (handled above).
            Describe(memberValue, path.Length == 0 ? name : $"{path}.{name}", depth + 1, lines, visited, owned: false);
        }
    }

    private static readonly Dictionary<Type, List<(string Name, Func<object, object?> Read)>> MemberCache = [];

    /// <summary>A type's public instance fields and readable properties, by name, but those <see cref="Skipped"/>.</summary>
    private static List<(string Name, Func<object, object?> Read)> Members(Type type)
    {
        if (MemberCache.TryGetValue(type, out var known)) return known;
        var members = new List<(string Name, Func<object, object?> Read)>();
        foreach (var field in type.GetFields(BindingFlags.Public | BindingFlags.Instance))
        {
            if (!Skipped.Contains(field.Name) && !field.Name.EndsWith("Handle", StringComparison.Ordinal))
                members.Add((field.Name, field.GetValue));
        }
        foreach (var property in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (property.GetIndexParameters().Length > 0 || !property.CanRead || Skipped.Contains(property.Name)
                || property.Name.EndsWith("Handle", StringComparison.Ordinal) || property.Name == "EqualityContract")
                continue;
            members.Add((property.Name, property.GetValue));
        }
        members.Sort((a, b) => string.CompareOrdinal(a.Name, b.Name));
        MemberCache[type] = members;
        return members;
    }

    private static string Number(double value)
        => double.IsFinite(value) ? Math.Round(value, 6).ToString("0.######", CultureInfo.InvariantCulture) : value.ToString(CultureInfo.InvariantCulture);

    /// <summary>The kind of an item key: <c>entity/Line</c>, <c>table/Layer</c>, <c>object/Layout</c>.</summary>
    private static string Kind(string key) => string.Join('/', key.Split('/').Take(2));

    /// <summary>A key or member path without its indices and names of numbered anonymous blocks.</summary>
    private static string Generalize(string text) => Index().Replace(text, "[]");

    [GeneratedRegex(@"\*([A-Za-z])\d+")]
    private static partial Regex AnonymousName();

    [GeneratedRegex(@"\[\d+\]")]
    private static partial Regex Index();
}

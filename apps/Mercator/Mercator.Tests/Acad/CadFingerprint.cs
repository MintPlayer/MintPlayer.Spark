using System.Collections;
using System.Globalization;
using System.Reflection;
using System.Text.RegularExpressions;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Objects;
using ACadSharp.Tables;
using ACadSharp.XData;

namespace Mercator.Tests.Acad;

/// <summary>
/// A drawing reduced to what a round trip must keep (spike S4, docs/mercator_PRD.md §5.1): every entity, table entry and
/// object, keyed by where it lives, as sorted <c>property=value</c> lines read by reflection, so every ACadSharp type is
/// covered without code per type. Handles, owners and reactors are left out (a writer renumbers them); a reference to a
/// named object (a layer, a linetype, a block) is its name; coordinates are rounded to a micrometre.
/// </summary>
internal static partial class CadFingerprint
{
    private const int MaxDepth = 6;

    private static readonly HashSet<string> Skipped =
    [
        "Handle", "Owner", "Document", "Reactors", "XDictionary", "ObjectType", "ObjectName", "SubclassMarker",
        "HasDynamicSubclass", "EntryHandles", "ClonningFlags", "Source",
    ];

    public static SortedDictionary<string, List<string>> Of(CadDocument doc)
    {
        var items = new SortedDictionary<string, List<string>>(StringComparer.Ordinal);
        Entities(items, "Model", doc.ModelSpace.Entities);
        foreach (var layout in doc.Layouts.Where(l => l.AssociatedBlock is not null && l.Name != Layout.ModelLayoutName))
            Entities(items, $"Layout {layout.Name}", layout.AssociatedBlock.Entities);
        foreach (var block in doc.BlockRecords.Where(b => !b.Name.StartsWith('*')))
            Entities(items, $"Block {block.Name}", block.Entities);

        Table(items, "Layer", doc.Layers);
        Table(items, "LineType", doc.LineTypes);
        Table(items, "TextStyle", doc.TextStyles);
        Table(items, "DimensionStyle", doc.DimensionStyles);
        Table(items, "AppId", doc.AppIds);
        Table(items, "UCS", doc.UCSs);
        Table(items, "View", doc.Views);
        Table(items, "VPort", doc.VPorts);
        Table(items, "BlockRecord", doc.BlockRecords.Where(b => !b.Name.StartsWith('*')));

        foreach (var layout in doc.Layouts) Item(items, $"object/Layout/{layout.Name}", layout);
        if (doc.Groups is { } groups)
            foreach (var group in groups) Item(items, $"object/Group/{group.Name}", group);
        if (doc.ImageDefinitions is { } images)
            foreach (var image in images) Item(items, $"object/ImageDefinition/{image.FileName}", image);
        if (doc.MLineStyles is { } mlineStyles)
            foreach (var style in mlineStyles) Item(items, $"object/MLineStyle/{style.Name}", style);
        if (doc.MLeaderStyles is { } mleaderStyles)
            foreach (var style in mleaderStyles) Item(items, $"object/MLeaderStyle/{style.Name}", style);
        // The root dictionary's own entries that an application adds; ACadSharp's defaults are compared with the rest.
        foreach (var entry in doc.RootDictionary.OfType<XRecord>()) Item(items, $"object/XRecord/{entry.Name}", entry);
        foreach (var dictionary in doc.RootDictionary.OfType<CadDictionary>().Where(d => !d.Name.StartsWith("ACAD_", StringComparison.Ordinal)))
            Item(items, $"object/Dictionary/{dictionary.Name}", dictionary);
        return items;
    }

    /// <summary>
    /// The keys and property paths in which <paramref name="after"/> differs from <paramref name="before"/>, and the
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

    private static void Table<T>(SortedDictionary<string, List<string>> items, string kind, IEnumerable<T> entries) where T : TableEntry
    {
        foreach (var entry in entries) Item(items, $"table/{kind}/{entry.Name}", entry);
    }

    private static void Item(SortedDictionary<string, List<string>> items, string key, CadObject value)
    {
        var lines = new List<string>();
        Describe(value, "", 0, lines, new HashSet<object>(ReferenceEqualityComparer.Instance), owned: true);
        if (value.XDictionary is { } xdictionary) Describe(xdictionary, "xdictionary", 1, lines, new HashSet<object>(ReferenceEqualityComparer.Instance), owned: true);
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
            case Color or Transparency or XRecord.Entry or ExtendedDataRecord:
                lines.Add($"{path}={value}");
                return;
            case CSMath.XY xy:
                lines.Add($"{path}=({Number(xy.X)}, {Number(xy.Y)})");
                return;
            case CSMath.XYZ xyz:
                lines.Add($"{path}=({Number(xyz.X)}, {Number(xyz.Y)}, {Number(xyz.Z)})");
                return;
        }

        // A reference to another object is its name: the layer, linetype, style or block, not its contents.
        if (value is CadObject reference && !owned)
        {
            lines.Add($"{path}=@{(reference is INamedCadObject named ? AnonymousName().Replace(named.Name, "*$1") : reference.GetType().Name)}");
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
            case ExtendedDataDictionary xdata:
                foreach (var (app, data) in xdata)
                    for (var i = 0; i < data.Records.Count; i++)
                        Describe(data.Records[i], $"{path}[{app.Name}][{i}]", depth + 1, lines, visited, owned: false);
                return;
            case CadDictionary dictionary:
                foreach (var entry in dictionary)
                    Describe(entry, $"{path}/{entry.Name}", depth + 1, lines, visited, owned: true);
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

        foreach (var property in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (property.GetIndexParameters().Length > 0 || Skipped.Contains(property.Name) || property.Name.EndsWith("Handle", StringComparison.Ordinal))
                continue;
            object? propertyValue;
            try
            {
                propertyValue = property.GetValue(value);
            }
            catch (TargetInvocationException exception)
            {
                propertyValue = $"!{exception.InnerException?.GetType().Name}";
            }
            // A property holding a CadObject refers to it, except the collections an object owns (handled above).
            Describe(propertyValue, path.Length == 0 ? property.Name : $"{path}.{property.Name}", depth + 1, lines, visited, owned: false);
        }
    }

    private static string Number(double value)
        => double.IsFinite(value) ? Math.Round(value, 6).ToString("0.######", CultureInfo.InvariantCulture) : value.ToString(CultureInfo.InvariantCulture);

    /// <summary>The kind of an item key: <c>entity/Line</c>, <c>table/Layer</c>, <c>object/Layout</c>.</summary>
    private static string Kind(string key) => string.Join('/', key.Split('/').Take(2));

    /// <summary>A key or property path without its indices and names of numbered anonymous blocks.</summary>
    private static string Generalize(string text) => Index().Replace(text, "[]");

    [GeneratedRegex(@"\*([A-Za-z])\d+")]
    private static partial Regex AnonymousName();

    [GeneratedRegex(@"\[\d+\]")]
    private static partial Regex Index();
}

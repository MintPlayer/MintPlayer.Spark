using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Migrations;
using Raven.Client.Documents;

namespace Mercator.Migrations;

/// <summary>
/// Two corrections of stored PCB drawings (#944), live ones and snapshots:
/// <list type="bullet">
/// <item>A value that was typed on a sheet changed only the text there. The part gets it as its own value, on its gates and its footprints, so the
/// parts list and the fab files have it too.</item>
/// <item>A shipped footprint's guides, board edges and keep-outs were put on the top copper. They go to the layer of their role, or to the fab layer
/// when the drawing has none.</item>
/// </list>
/// </summary>
/// <remarks>
/// A shape is moved only when it is where the shipped footprint has a guide, an edge or a keep-out, and no copper: what a user drew on the copper stays.
/// Only RavenDB ever held such data.
/// </remarks>
public partial class M_202612242000_PcbValuesAndGuides : ISparkMigration
{
    public static long Version => 202612242000;

    public static string? Description => "PCB: a value typed on a sheet is the part's own, and a footprint's guides are off the copper";

    // The roles of a layer (PcbLayerRole) this is about.
    private const int Copper = 1;
    private const int FabTop = 8;
    private const int Outline = 12;
    private const int KeepOut = 13;
    private const int User = 15;

    private const double Nearly = 1e-5;

    [Inject] private readonly IDocumentStore? raven;
    [Inject] private readonly IOptions<MercatorPcbPacks>? packs;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null) return;

        var drawings = new List<Drawing>();
        using (var session = raven.OpenAsyncSession())
        {
            await using var stream = await session.Advanced.StreamAsync<Drawing>("Drawings/", token: cancellationToken);
            while (await stream.MoveNextAsync())
            {
                if (stream.Current.Document is not { Kind: EMercatorDrawingKind.PcbDesign or EMercatorDrawingKind.PcbFootprint } drawing) continue;
                drawing.Id = stream.Current.Id;
                drawings.Add(drawing);
            }
        }

        var shipped = new ShippedFootprints(packs?.Value.Folder);
        // A design's block has the name of the footprint drawing it was copied from, which its owner may have renamed.
        var origins = drawings.Where(d => d.Kind == EMercatorDrawingKind.PcbFootprint && d.Upstream is not null).ToLookup(d => (d.CreatedBy, d.Name), d => d.Upstream!);

        foreach (var drawing in drawings)
        {
            var key = drawing.Id!["Drawings/".Length..];
            var cells = await CellsAsync(key, cancellationToken);
            foreach (var generation in cells.GroupBy(c => c.Generation, c => c.Id))
            {
                if (await HeadAsync(key, generation.Key, cancellationToken) is not { } head) continue;
                Func<string, IReadOnlyList<Guide>> guidesOf = drawing.Kind == EMercatorDrawingKind.PcbFootprint
                    ? _ => drawing.Upstream is { } upstream ? shipped.Guides(upstream) : []
                    : owner => head.Blocks.TryGetValue(owner, out var name) ? [.. origins[(drawing.CreatedBy, name)].Distinct().SelectMany(shipped.Guides), .. shipped.GuidesByName(name)] : [];
                var values = drawing.Kind == EMercatorDrawingKind.PcbDesign ? await TypedValuesAsync(generation, head, cancellationToken) : new TypedValues();
                foreach (var cell in generation)
                    await CorrectCellAsync(drawing.Id, cell, line => Correct(line, head, guidesOf, values), cancellationToken);
            }
        }
    }

    private static string? Correct(string line, Head head, Func<string, IReadOnlyList<Guide>> guidesOf, TypedValues values)
    {
        if (Parse(line) is not var (entry, handle, record)) return null;
        var changed = MoveOffCopper(record, head, guidesOf);
        changed |= values.Parts.Count > 0 && GiveValue(handle, record, values);
        return changed ? entry.ToJsonString(AsWritten) : null;
    }

    private static (JsonArray Entry, string Handle, JsonObject Record)? Parse(string line)
        => line.Length > 0 && JsonNode.Parse(line) is JsonArray { Count: 2 } entry && entry[0] is JsonValue handle && entry[1] is JsonObject record ? (entry, (string)handle!, record) : null;

    // ---- What a drawing's head says ----

    private sealed class Head
    {
        /// <summary>The role of each layer that has one, by its handle.</summary>
        public Dictionary<string, int> Roles { get; } = [];
        /// <summary>The name of each block, by its handle.</summary>
        public Dictionary<string, string> Blocks { get; } = [];
        public Dictionary<int, JsonObject> Components { get; } = [];
    }

    private async Task<Head?> HeadAsync(string key, string generation, CancellationToken cancellationToken)
    {
        using var session = raven!.OpenAsyncSession();
        var content = await session.LoadAsync<DrawingContent>($"DrawingContents/{key}", cancellationToken);
        if (content?.Generation != generation) content = await session.LoadAsync<DrawingContent>($"DrawingContents/{key}/{generation}", cancellationToken);
        // Cells of an import that was never finished.
        if (content is null) return null;

        var head = new Head();
        // A design that was not saved since its components became records of their own has them in its header.
        if (JsonNode.Parse(content.Head)?["document"]?["header"]?["pcb"]?["components"] is JsonArray components)
            foreach (var component in components.OfType<JsonObject>()) head.Components[Number(component, "id")] = component;

        await using var stream = await session.Advanced.StreamAsync<DrawingChunk>($"DrawingChunks/{key}/{generation}/", token: cancellationToken);
        while (await stream.MoveNextAsync())
        {
            var chunk = stream.Current.Document;
            if (chunk.Key.Length != content.ChunkDepth || JsonNode.Parse(chunk.Json) is not JsonObject records) continue;
            foreach (var (handle, node) in records)
            {
                if (node is not JsonObject record) continue;
                switch (Text(record, "$t"))
                {
                    case "Layer" when record["pcb"] is JsonObject pcb:
                        head.Roles[handle] = Number(pcb, "role");
                        break;
                    case "BlockRecord":
                        head.Blocks[handle] = Text(record, "name");
                        break;
                    case "PcbComponent":
                        head.Components[Number(record, "id")] = record;
                        break;
                }
            }
        }
        return head;
    }

    // ---- The copper ----

    /// <summary>A shape of a shipped footprint: what it is, its numbers (its points, then a radius and angles) and its text.</summary>
    private sealed record Guide(string Type, double[] Numbers, string Text, int Role)
    {
        public bool Is(string type, IReadOnlyList<double?> numbers, string text)
            => Type == type && Text == text && Numbers.Length == numbers.Count
                // A number the record leaves out is a default, and says nothing.
                && Numbers.Zip(numbers).All(pair => pair.Second is not { } stored || Math.Abs(pair.First - stored) <= Nearly);
    }

    private static bool MoveOffCopper(JsonObject record, Head head, Func<string, IReadOnlyList<Guide>> guidesOf)
    {
        if (record["layer"] is not JsonObject layer || !head.Roles.TryGetValue(Text(layer, "$h"), out var role) || role != Copper) return false;
        if (record["owner"] is not JsonObject owner || ShapeOf(record) is not var (type, numbers, text)) return false;
        var same = guidesOf(Text(owner, "$h")).Where(guide => guide.Is(type, numbers, text)).ToList();
        if (same.Count == 0 || same.Any(guide => guide.Role == Copper)) return false;
        var to = LayerOf(same[0].Role) ?? LayerOf(FabTop);
        if (to is null) return false;
        record["layer"] = new JsonObject { ["$h"] = to };
        return true;

        string? LayerOf(int wanted) => head.Roles.Where(pair => pair.Value == wanted).Select(pair => pair.Key).Order(StringComparer.Ordinal).FirstOrDefault();
    }

    /// <summary>An entity as a <see cref="Guide"/> has it; null for one that no shape of a footprint becomes.</summary>
    private static (string Type, List<double?> Numbers, string Text)? ShapeOf(JsonObject record)
    {
        var type = Text(record, "$t");
        List<double?>? numbers = type switch
        {
            "Line" => [.. Point("startPoint"), .. Point("endPoint")],
            "Circle" => [.. Point("center"), Real(record, "radius")],
            "Arc" => [.. Point("center"), Real(record, "radius"), Real(record, "startAngle"), Real(record, "endAngle")],
            "LwPolyline" => [.. (record["vertices"] as JsonArray ?? []).OfType<JsonObject>().SelectMany(vertex => Coordinates(vertex["location"]))],
            "TextEntity" => [.. Point("insertPoint")],
            _ => null,
        };
        return numbers is null ? null : (type, numbers, Text(record, "value"));

        IEnumerable<double?> Point(string name) => Coordinates(record[name]);
        static IEnumerable<double?> Coordinates(JsonNode? point) => [Real(point as JsonObject, "x"), Real(point as JsonObject, "y")];
    }

    /// <summary>The shipped packs' footprints, read by library when one is asked for. Without the packs there are none.</summary>
    private sealed class ShippedFootprints(string? folder)
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private sealed record Index(List<IndexFile>? Files, List<IndexEntry>? Entries);
        private sealed record IndexFile(string Source, string Library, string Path);
        private sealed record IndexEntry(string Kind, string Source, string Library, string Name);
        private sealed record Library(List<Footprint>? Footprints);
        private sealed record Footprint(string Name, List<Shape>? Shapes);
        private sealed record Shape(int Kind, int Role, double[]? Points, double Radius, double StartAngle, double EndAngle, string? Text);

        private readonly Index index = Read<Index>(folder, "index.json.gz") ?? new Index([], []);
        private readonly Dictionary<(string, string), Dictionary<string, IReadOnlyList<Guide>>> libraries = [];
        private ILookup<string, IndexEntry>? byName;

        public IReadOnlyList<Guide> Guides(string upstream)
            => PcbKinds.TryUpstream(upstream, out var part) ? Guides(part.Source, part.Library, part.Name) : [];

        public IEnumerable<Guide> GuidesByName(string name)
            => (byName ??= (index.Entries ?? []).Where(entry => entry.Kind == "footprint").ToLookup(entry => entry.Name))[name].SelectMany(entry => Guides(entry.Source, entry.Library, entry.Name));

        private IReadOnlyList<Guide> Guides(string source, string library, string name)
        {
            if (!libraries.TryGetValue((source, library), out var footprints))
            {
                libraries[(source, library)] = footprints = [];
                var file = (index.Files ?? []).FirstOrDefault(one => one.Source == source && one.Library == library);
                foreach (var footprint in (file is null ? null : Read<Library>(folder, file.Path))?.Footprints ?? [])
                {
                    var guides = (footprint.Shapes ?? []).Where(shape => shape.Role is 0 or Copper or Outline or KeepOut or User).Select(GuideOf).OfType<Guide>().ToList();
                    // Only copper: nothing of it went wrong.
                    if (guides.Any(guide => guide.Role != Copper)) footprints.TryAdd(footprint.Name, guides);
                }
            }
            return footprints.GetValueOrDefault(name) ?? [];
        }

        private static Guide? GuideOf(Shape shape)
        {
            var points = shape.Points ?? [];
            var role = shape.Role == 0 ? User : shape.Role;
            return shape.Kind switch
            {
                0 => new Guide("Line", points, "", role),
                1 => new Guide("Arc", [.. points, shape.Radius, shape.StartAngle, shape.EndAngle], "", role),
                2 => new Guide("Circle", [.. points, shape.Radius], "", role),
                3 when points is [var x1, var y1, var x2, var y2] => new Guide("LwPolyline", [x1, y1, x2, y1, x2, y2, x1, y2], "", role),
                4 => new Guide("LwPolyline", points, "", role),
                5 => new Guide("TextEntity", points, shape.Text ?? "", role),
                _ => null,
            };
        }

        private static T? Read<T>(string? folder, string path) where T : class
        {
            var file = folder is null ? null : Path.Combine(folder, path);
            if (file is null || !File.Exists(file)) return null;
            using var stream = File.OpenRead(file);
            using var unzipped = new GZipStream(stream, CompressionMode.Decompress);
            return JsonSerializer.Deserialize<T>(unzipped, Json);
        }
    }

    // ---- The values ----

    private sealed class TypedValues
    {
        /// <summary>The value a sheet shows for a part, by the part's id, where the part has another.</summary>
        public Dictionary<int, string> Parts { get; } = [];
        /// <summary>The value texts of those parts, by their handles: a footprint's shows it too.</summary>
        public Dictionary<string, string> Texts { get; } = [];
    }

    private async Task<TypedValues> TypedValuesAsync(IEnumerable<string> cells, Head head, CancellationToken cancellationToken)
    {
        var placed = new List<(JsonObject Part, List<string> Attributes)>();
        var texts = new Dictionary<string, string>();
        foreach (var cell in cells)
        {
            await ReadCellAsync(cell, line =>
            {
                if (!line.Contains("\"PcbPart\"", StringComparison.Ordinal) && !line.Contains("\"AttributeEntity\"", StringComparison.Ordinal)) return;
                if (Parse(line) is not var (_, handle, record)) return;
                if (Text(record, "$t") == "AttributeEntity" && Text(record, "tagName").Equals("VALUE", StringComparison.OrdinalIgnoreCase)) texts[handle] = Text(record, "value");
                else if (Text(record, "$t") == "Insert" && record["pcb"]?["part"] is JsonObject part)
                    placed.Add((part, [.. (record["attributes"] as JsonArray ?? []).OfType<JsonObject>().Select(attribute => Text(attribute, "$h"))]));
            }, cancellationToken);
        }

        var typed = new TypedValues();
        foreach (var (part, attributes) in placed)
        {
            // A gate on a sheet; a footprint has none, and only follows.
            if (Text(part, "gate").Length == 0) continue;
            if (attributes.Where(texts.ContainsKey).Select(handle => texts[handle]).FirstOrDefault() is not { } shown || shown.Trim().Length == 0) continue;
            var component = head.Components.GetValueOrDefault(Number(part, "component"));
            var own = Fields(part);
            if (shown == PartValue(own, component) || shown == Field(own, "Value") || shown == Text(component, "name")) continue;
            typed.Parts.TryAdd(Number(part, "id"), shown);
        }
        foreach (var (part, attributes) in placed)
        {
            if (!typed.Parts.TryGetValue(Number(part, "id"), out var value)) continue;
            foreach (var handle in attributes.Where(texts.ContainsKey)) typed.Texts[handle] = value;
        }
        return typed;
    }

    private static bool GiveValue(string handle, JsonObject record, TypedValues values)
    {
        if (values.Texts.TryGetValue(handle, out var shown))
        {
            if (Text(record, "value") == shown) return false;
            record["value"] = shown;
            if (record["mText"] is JsonObject text) text["value"] = shown;
            return true;
        }
        if (record["pcb"]?["part"] is not JsonObject part || !values.Parts.TryGetValue(Number(part, "id"), out var value)) return false;
        if (part["parameters"] is not JsonArray parameters) part["parameters"] = parameters = [];
        var own = parameters.OfType<JsonObject>().FirstOrDefault(parameter => Text(parameter, "name").Equals("Value", StringComparison.OrdinalIgnoreCase));
        if (own is null) parameters.Add((JsonNode)new JsonObject { ["$t"] = "PcbParameter", ["name"] = "Value", ["value"] = value.Trim() });
        else if (Text(own, "value") == value.Trim()) return false;
        else own["value"] = value.Trim();
        return true;
    }

    /// <summary>The value the parts list gives a part (`partValue` in the editor): its own, else its component's, with the placeholders filled, else the MPN, else the name.</summary>
    private static string PartValue(List<(string Name, string Value)> own, JsonObject? component)
    {
        var defaults = Fields(component);
        var filled = Placeholder().Replace(Of("Value"), match =>
            match.Groups[1].Value.Split([" or ", "|"], StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                .Select(name => Of(name) is { Length: > 0 } value ? value : name.Equals("device", StringComparison.OrdinalIgnoreCase) ? Text(component, "name") : "")
                .FirstOrDefault(value => value.Length > 0) ?? "").Trim();
        return filled.Length > 0 ? filled : Of("MPN") is { Length: > 0 } mpn ? mpn : Text(component, "name");

        string Of(string name) => Field(own, name) is { Length: > 0 } value ? value : Field(defaults, name);
    }

    [GeneratedRegex(@"\{([^{}]*)\}")]
    private static partial Regex Placeholder();

    private static List<(string Name, string Value)> Fields(JsonObject? holder)
        => [.. (holder?["parameters"] as JsonArray ?? []).OfType<JsonObject>().Select(parameter => (Text(parameter, "name"), Text(parameter, "value")))];

    private static string Field(List<(string Name, string Value)> fields, string name)
        => fields.FirstOrDefault(field => field.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).Value ?? "";

    // A record leaves out what has its default.
    private static string Text(JsonObject? record, string name) => record?[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : "";
    private static int Number(JsonObject record, string name) => record[name] is JsonValue value && value.TryGetValue<int>(out var number) ? number : 0;
    private static double? Real(JsonObject? record, string name) => record?[name] is JsonValue value && value.TryGetValue<double>(out var number) ? number : null;
}

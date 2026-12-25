using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using System.Text.RegularExpressions;

namespace Mercator.Pcb.Packs;

/// <summary>What a build made and left out: written as <c>report.json</c> beside the packs, and summed up on the console.</summary>
internal sealed class PackReport
{
    public List<PackSourceCount> Sources { get; } = [];
    public SortedDictionary<string, List<PackSkip>> Skipped { get; } = new(StringComparer.Ordinal);
    public List<string> OffGridPins { get; } = [];
    public List<PackGap> Gaps { get; } = [];
    public List<PackageCoverage> Packages { get; } = [];
    public double Seconds { get; set; }

    /// <summary>The 3D models the footprints name (#876): how many, and the bytes of those of LibrePCB (KiCad's size is not known to the build).</summary>
    public int Models { get; set; }
    public long ModelBytes { get; set; }
    public List<string> ModelsMissing { get; } = [];

    public string Summary()
    {
        var lines = Sources.Select(source =>
            $"{source.Source}: {source.Libraries} libraries, {source.Symbols} symbols, {source.Footprints} footprints, " +
            $"{source.Components} components; {source.Skipped} left out or trimmed");
        lines = lines.Concat(Packages.Select(p => $"packages: {p.Keyed} of {p.Footprints} footprints have a package key, in {p.Keys} keys"));
        return string.Join(Environment.NewLine, lines
            .Append($"{Models} 3D models ({ModelBytes / 1_000_000.0:0.0} MB of LibrePCB's), {ModelsMissing.Count} named by a KiCad footprint and not in kicad-packages3D.")
            .Append($"{OffGridPins.Count} pins off the {PackChecks.Grid} mm grid, {Gaps.Count} gaps in the families probed, {Seconds:0.0} s."));
    }
}

/// <summary>How many footprints got a package key (packagename.pg), and how many distinct keys that made.</summary>
internal sealed record PackageCoverage(int Footprints, int Keyed, int Keys);

internal sealed record PackSourceCount(string Source, int Libraries, int Symbols, int Footprints, int Components, int Skipped);

/// <summary>
/// The packs on disk (S12): <c>&lt;source&gt;/&lt;library&gt;.json.gz</c> per library, <c>index.json.gz</c> with every part and file,
/// <c>basics.json.gz</c> with the parts panel's Basics (<see cref="PackBasics"/>), and <c>report.json</c>. JSON is the pack format's members as they are (camelCase fields, enums as numbers), every number
/// rounded to six decimals but a pin's angle, which keeps twelve. The folder is built beside the target and swapped in whole, so a failed build leaves the old packs.
/// </summary>
internal static class PackOutput
{
    internal static readonly JsonSerializerOptions PackJson = new()
    {
        IncludeFields = true,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver { Modifiers = { KeepPinAngles } },
        Converters = { new RoundedDouble() },
    };

    /// <summary>As <see cref="PackJson"/>, with the Basics' own members in camelCase: the pack format's are so already.</summary>
    internal static readonly JsonSerializerOptions BasicsJson = new(PackJson) { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private static readonly JsonSerializerOptions ReportJson = new()
    {
        IncludeFields = true,
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new RoundedDouble() },
    };

    public static void Write(IReadOnlyList<SourcedLibrary> libraries, string folder, PackReport report, Stopwatch clock, ModelManifest models, PackedBasics basics)
    {
        var target = Path.GetFullPath(folder);
        var building = target + ".building";
        if (Directory.Exists(building))
            Directory.Delete(building, recursive: true);
        Directory.CreateDirectory(building);

        var index = new PackIndex();
        var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var sourced in libraries.OrderBy(library => library.Library.source, StringComparer.Ordinal).ThenBy(library => library.Library.name, StringComparer.Ordinal))
        {
            var library = sourced.Library;
            if (sourced.Conversion.skipped.Count > 0)
            {
                if (!report.Skipped.TryGetValue(library.source, out var skipped))
                    report.Skipped[library.source] = skipped = [];
                skipped.AddRange(sourced.Conversion.skipped);
            }

            var parts = library.symbols.Count + library.footprints.Count + library.components.Count;
            if (parts == 0)
                continue;
            var path = UniquePath(paths, library.source, library.name);
            WriteGzip(Path.Combine(building, path), library);
            index.files.Add(new PackFile
            {
                source = library.source,
                library = library.name,
                licence = library.licence,
                version = library.version,
                path = path,
                parts = parts,
                url = sourced.Url,
            });
            foreach (var symbol in library.symbols)
                index.entries.Add(Entry("symbol", library, symbol.name, symbol.description, symbol.keywords, PackHash.Of(symbol)));
            foreach (var footprint in library.footprints)
                index.entries.Add(FootprintEntry(library, footprint));
            foreach (var component in library.components)
                index.entries.Add(Entry("component", library, component.name, component.description, component.keywords, PackHash.Of(component)));
        }

        foreach (var source in libraries.GroupBy(library => library.Library.source).OrderBy(group => group.Key, StringComparer.Ordinal))
        {
            report.Sources.Add(new PackSourceCount(
                source.Key,
                source.Count(),
                source.Sum(library => library.Library.symbols.Count),
                source.Sum(library => library.Library.footprints.Count),
                source.Sum(library => library.Library.components.Count),
                source.Sum(library => library.Conversion.skipped.Count)));
        }

        WriteGzip(Path.Combine(building, "index.json.gz"), index);
        WriteGzip(Path.Combine(building, ModelsFile), models, ModelsJson);
        WriteGzip(Path.Combine(building, "basics.json.gz"), basics, BasicsJson);
        report.Seconds = clock.Elapsed.TotalSeconds;
        File.WriteAllText(Path.Combine(building, "report.json"), JsonSerializer.Serialize(report, ReportJson));
        Replace(target, building);
    }

    /// <summary>A footprint's entry with its package (packagename.pg, D30): the key the unified catalogue merges by, the land kind and the variant; all empty without a key.</summary>
    private static PackIndexEntry FootprintEntry(PackLibrary library, PackFootprint footprint)
    {
        var entry = Entry("footprint", library, footprint.name, footprint.description, footprint.keywords, PackHash.Of(footprint));
        var package = PackagenameModule.parsePackage(library.source, footprint.name);
        if (package.key.Length > 0)
        {
            entry.packageKey = package.key;
            entry.landKind = package.landKind;
            entry.variant = package.variant;
        }

        return entry;
    }

    private static PackIndexEntry Entry(string kind, PackLibrary library, string name, string description, string keywords, string hash)
        => new() { kind = kind, source = library.source, library = library.name, name = name, description = description, keywords = keywords, hash = hash };

    /// <summary>A file name from the library's name (LibrePCB's have spaces, slashes and ampersands), unique in the packs even on a case-blind disk.</summary>
    private static string UniquePath(HashSet<string> paths, string source, string library)
    {
        var slug = Regex.Replace(library, "[^A-Za-z0-9._-]+", "_").Trim('_', '.');
        if (slug.Length == 0)
            slug = "library";
        var path = $"{source}/{slug}.json.gz";
        for (var n = 2; !paths.Add(path); n++)
            path = $"{source}/{slug}-{n}.json.gz";
        return path;
    }

    /// <summary>The model manifest (#876), read by the server's mirror: camelCase, as the server's web options read it.</summary>
    public const string ModelsFile = "models.json.gz";

    private static readonly JsonSerializerOptions ModelsJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private static void WriteGzip<T>(string file, T value, JsonSerializerOptions? options = null)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        using var stream = File.Create(file);
        using var gzip = new GZipStream(stream, CompressionLevel.SmallestSize);
        JsonSerializer.Serialize(gzip, value, options ?? PackJson);
    }

    /// <summary>Swaps the new packs in. Refuses to delete a folder that is neither empty nor a packs folder (one with index.json.gz).</summary>
    private static void Replace(string target, string building)
    {
        if (Directory.Exists(target))
        {
            if (Directory.EnumerateFileSystemEntries(target).Any() && !File.Exists(Path.Combine(target, "index.json.gz")))
                throw new PackBuildException($"{target} is not a packs folder (it has no index.json.gz): not replacing it. The new packs are in {building}.");
            Directory.Delete(target, recursive: true);
        }

        Directory.Move(building, target);
    }

    /// <summary>The decimals a pin's angle keeps.</summary>
    internal const int AngleDecimals = 12;

    /// <summary>
    /// A pin's free end is its length along its angle, and a wire joins it within a nanometre. At six decimals the end of a 3.81 mm pin that
    /// points left was 1.3 nm off, so wires did not join a shipped header (#942). Only pins: nothing else is joined along an angle, and a part
    /// whose numbers move becomes a new version.
    /// </summary>
    private static void KeepPinAngles(JsonTypeInfo type)
    {
        if (type.Type != typeof(PackPin)) return;
        foreach (var property in type.Properties)
            if (property.Name == nameof(PackPin.rotation)) property.CustomConverter = new RoundedDouble(AngleDecimals);
    }

    /// <summary>Six decimals: a nanometre in mm, a microradian. A converter's float noise (0.30000000000000004) costs bytes and means nothing.</summary>
    private sealed class RoundedDouble(int decimals = 6) : JsonConverter<double>
    {
        public override double Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.GetDouble();

        public override void Write(Utf8JsonWriter writer, double value, JsonSerializerOptions options)
        {
            var rounded = Math.Round(value, decimals);
            writer.WriteNumberValue(rounded == 0 ? 0 : rounded);
        }
    }
}

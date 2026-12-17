using System.IO.Compression;

namespace Mercator.Pcb.Packs;

/// <summary>A converted library with its upstream's home page, for the attribution.</summary>
internal sealed record SourcedLibrary(PackConversion Conversion, string Url, Pin? Pin = null)
{
    public PackLibrary Library => Conversion.library;
}

/// <summary>
/// KiCad's libraries (D8, S11): every <c>.kicad_sym</c> of the symbols archive and every <c>.pretty</c> folder of the footprints
/// archive, read by <c>kicad.pg</c>. A symbol library and a footprint library of one name (KiCad has both a Connector and a
/// Connector.pretty) are one pack library: a component's references (<c>Connector:...</c>) find the symbol or the footprint by
/// what they refer to.
/// </summary>
internal static class KicadPacks
{
    public const string Source = "kicad";
    public const string Licence = "CC-BY-SA-4.0";

    public static List<SourcedLibrary> Read(IEnumerable<Pin> pins, IReadOnlyDictionary<Pin, string> archives)
    {
        var libraries = new SortedDictionary<string, SourcedLibrary>(StringComparer.Ordinal);
        foreach (var pin in pins)
        {
            var conversions = pin.Id switch
            {
                "symbols" => ReadSymbols(archives[pin]),
                "footprints" => ReadFootprints(archives[pin]),
                _ => throw new PackBuildException($"pins.txt: kicad {pin.Id} is neither symbols nor footprints."),
            };
            foreach (var conversion in conversions)
                Merge(libraries, conversion, pin);
        }

        return [.. libraries.Values];
    }

    /// <summary>
    /// The symbol libraries: a <c>.kicad_sym</c> file at the top, or a <c>.kicad_symdir</c> folder of one file per symbol, as
    /// KiCad's own library is kept since KiCad 10. A folder's files are read together, because a symbol extends a parent in
    /// another file.
    /// </summary>
    private static List<PackConversion> ReadSymbols(string archive)
    {
        using var zip = ZipFile.OpenRead(archive);
        var libraries = new SortedDictionary<string, List<ZipArchiveEntry>>(StringComparer.Ordinal);
        foreach (var entry in zip.Entries.OrderBy(entry => entry.FullName, StringComparer.Ordinal))
        {
            var path = Archives.RelativePath(entry);
            if (!path.EndsWith(".kicad_sym", StringComparison.Ordinal))
                continue;
            var parts = path.Split('/');
            var library = parts.Length switch
            {
                1 => parts[0][..^".kicad_sym".Length],
                2 when parts[0].EndsWith(".kicad_symdir", StringComparison.Ordinal) => parts[0][..^".kicad_symdir".Length],
                _ => null,
            };
            if (library is null)
                continue;
            if (!libraries.TryGetValue(library, out var files))
                libraries[library] = files = [];
            files.Add(entry);
        }

        var names = libraries.Keys.ToList();
        var results = new PackConversion[names.Count];
        var reading = new Lock();
        Parallel.For(0, names.Count, i =>
        {
            var texts = new List<string>();
            lock (reading)
            {
                foreach (var entry in libraries[names[i]])
                    texts.Add(Archives.ReadText(entry));
            }

            results[i] = KicadModule.readKicadSymbolFiles(texts, names[i]);
        });
        return [.. results];
    }

    private static List<PackConversion> ReadFootprints(string archive)
    {
        using var zip = ZipFile.OpenRead(archive);
        var files = zip.Entries
            .Select(entry => (Entry: entry, Path: Archives.RelativePath(entry)))
            .Select(file => (file.Entry, file.Path, Slash: file.Path.IndexOf(".pretty/", StringComparison.Ordinal)))
            .Where(file => file.Slash > 0 && file.Path.EndsWith(".kicad_mod", StringComparison.Ordinal) && file.Path.IndexOf('/') == file.Slash + ".pretty".Length)
            .OrderBy(file => file.Path, StringComparer.Ordinal)
            .ToList();
        var results = new (string Library, PackConversion Conversion)[files.Count];
        var reading = new Lock();
        Parallel.For(0, files.Count, i =>
        {
            string text;
            lock (reading)
                text = Archives.ReadText(files[i].Entry);
            var library = files[i].Path[..files[i].Slash];
            results[i] = (library, KicadModule.readKicadFootprint(text, library));
        });

        var libraries = new List<PackConversion>();
        foreach (var group in results.GroupBy(result => result.Library))
        {
            var merged = new PackConversion();
            merged.library.name = group.Key;
            foreach (var (_, conversion) in group)
            {
                merged.library.footprints.AddRange(conversion.library.footprints);
                merged.skipped.AddRange(conversion.skipped);
            }

            libraries.Add(merged);
        }

        return libraries;
    }

    private static void Merge(SortedDictionary<string, SourcedLibrary> libraries, PackConversion conversion, Pin pin)
    {
        var name = conversion.library.name;
        if (!libraries.TryGetValue(name, out var into))
        {
            libraries[name] = into = new SourcedLibrary(new PackConversion(), pin.Home);
            into.Library.name = name;
            into.Library.source = Source;
            into.Library.licence = Licence;
            into.Library.version = pin.Version;
        }

        into.Library.symbols.AddRange(conversion.library.symbols);
        into.Library.footprints.AddRange(conversion.library.footprints);
        into.Library.components.AddRange(conversion.library.components);
        into.Conversion.skipped.AddRange(conversion.skipped);
    }
}

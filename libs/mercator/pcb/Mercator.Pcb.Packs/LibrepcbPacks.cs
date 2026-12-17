using System.IO.Compression;

namespace Mercator.Pcb.Packs;

/// <summary>
/// LibrePCB's official libraries (D8, S13), read by <c>librepcb.pg</c>. They reference each other's elements by UUID (most
/// depend on LibrePCB Base), so one reader takes every library's elements before it resolves anything, and returns each library
/// with its own elements.
/// </summary>
internal static class LibrepcbPacks
{
    public const string Source = "librepcb";
    public const string Licence = "CC0-1.0";

    /// <summary>The element files of a library, by folder, and what the reader takes from each.</summary>
    private static readonly (string Folder, string File, string Kind)[] Elements =
    [
        ("sym", "symbol.lp", "symbol"),
        ("pkg", "package.lp", "footprint"),
        ("cmp", "component.lp", "component"),
        ("dev", "device.lp", "component"),
    ];

    public static List<SourcedLibrary> Read(IEnumerable<Pin> pins, IReadOnlyDictionary<Pin, string> archives)
    {
        var reader = new LibrepcbReader();
        var pinOf = new Dictionary<string, Pin>(StringComparer.Ordinal);
        var refused = new List<PackSkip>();
        foreach (var pin in pins.OrderBy(pin => pin.Id, StringComparer.Ordinal))
        {
            using var zip = ZipFile.OpenRead(archives[pin]);
            var files = zip.Entries
                .Select(entry => (Entry: entry, Path: Archives.RelativePath(entry)))
                .OrderBy(file => file.Path, StringComparer.Ordinal)
                .ToList();
            var libraryFile = files.FirstOrDefault(file => file.Path == "library.lp");
            if (libraryFile.Entry is null)
                throw new PackBuildException($"librepcb {pin.Id}: the archive has no library.lp at its top.");
            var library = LibraryName(Archives.ReadText(libraryFile.Entry), pin.Id);
            if (!pinOf.TryAdd(library, pin))
                throw new PackBuildException($"librepcb {pin.Id}: {pinOf[library].Id} has the same library name, {library}.");

            foreach (var (entry, path) in files)
            {
                var parts = path.Split('/');
                if (parts.Length != 3)
                    continue;
                var element = Array.Find(Elements, element => element.Folder == parts[0] && element.File == parts[2]);
                if (element.Folder is null)
                    continue;
                var text = Archives.ReadText(entry);
                var why = element.Folder switch
                {
                    "sym" => reader.addSymbol(text, library),
                    "pkg" => reader.addPackage(text, library),
                    "cmp" => reader.addComponent(text, library),
                    _ => reader.addDevice(text, library),
                };
                if (why.Length > 0)
                    refused.Add(new PackSkip { library = library, name = parts[1], kind = element.Kind, reason = why });
            }
        }

        var libraries = new List<SourcedLibrary>();
        foreach (var conversion in reader.finish())
        {
            var name = conversion.library.name;
            if (!pinOf.TryGetValue(name, out var pin))
                throw new PackBuildException($"librepcb: the reader returned a library nobody fed it, {name}.");
            conversion.library.source = Source;
            conversion.library.licence = Licence;
            conversion.library.version = pin.Version;
            conversion.skipped.AddRange(refused.Where(skip => skip.library == name));
            libraries.Add(new SourcedLibrary(conversion, pin.Home, pin));
        }

        return libraries;
    }

    /// <summary>The library's display name from its <c>library.lp</c> (<c>(name "LibrePCB Base")</c>), else the archive's id.</summary>
    private static string LibraryName(string text, string fallback)
    {
        var parse = SexprModule.parseSExpr(text);
        var name = parse.root?.childText("name") ?? "";
        return name.Length > 0 ? name : fallback;
    }
}

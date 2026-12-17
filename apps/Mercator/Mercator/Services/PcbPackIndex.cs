using System.IO.Compression;
using System.Text.Json;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Services;

/// <summary>Where the built-in PCB packs are (docs/mercator_pcb_PRD.md §5.4 L5): the app's <c>packs</c> folder.</summary>
public sealed class MercatorPcbPacks
{
    public string? Folder { get; set; }
}

/// <summary>
/// The built-in packs' index as the server reads it (docs/mercator_pcb_PRD.md D8, §5.4 L8): each library file's source,
/// licence, version and home page, for the attribution on <c>/licenses</c>, and which components exist, so a copy's source and
/// licence are the server's word and not the browser's. Read once, from the folder the image's <c>packs</c> stage fills (the
/// same files <c>/packs</c> serves). Without the folder there are no built-in parts, and a copy is refused.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class PcbPackIndex
{
    [Inject] private readonly IOptions<MercatorPcbPacks> options;

    private readonly Lock gate = new();
    private Snapshot? snapshot;

    /// <summary>A library file of the packs, as the index lists it.</summary>
    public sealed record PackFile(string Source, string Library, string Licence, string Version, string Path, int Parts, string Url);

    private sealed record IndexEntry(string Kind, string Source, string Library, string Name);

    private sealed record IndexDocument(List<PackFile>? Files, List<IndexEntry>? Entries);

    private sealed record Snapshot(IReadOnlyList<PackFile> Files, IReadOnlyDictionary<(string, string), PackFile> ByLibrary, HashSet<(string, string, string)> Components);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Every library file, as the index lists them; none without the packs.</summary>
    public IReadOnlyList<PackFile> Files => Read().Files;

    /// <summary>The file a built-in component is in, or null when there is no such component.</summary>
    public PackFile? ComponentFile(string source, string library, string name)
    {
        var read = Read();
        return read.Components.Contains((source, library, name)) ? read.ByLibrary.GetValueOrDefault((source, library)) : null;
    }

    private Snapshot Read()
    {
        if (snapshot is { } read) return read;
        lock (gate)
            return snapshot ??= Load(options.Value.Folder);
    }

    private static Snapshot Load(string? folder)
    {
        var path = folder is null ? null : System.IO.Path.Combine(folder, "index.json.gz");
        if (path is null || !File.Exists(path)) return new Snapshot([], new Dictionary<(string, string), PackFile>(), []);
        using var file = File.OpenRead(path);
        using var unzipped = new GZipStream(file, CompressionMode.Decompress);
        var index = JsonSerializer.Deserialize<IndexDocument>(unzipped, Json);
        var files = index?.Files ?? [];
        var byLibrary = new Dictionary<(string, string), PackFile>();
        foreach (var packFile in files) byLibrary.TryAdd((packFile.Source, packFile.Library), packFile);
        var components = (index?.Entries ?? []).Where(e => e.Kind == "component").Select(e => (e.Source, e.Library, e.Name)).ToHashSet();
        return new Snapshot(files, byLibrary, components);
    }
}

using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Mercator.Pcb.Packs;

/// <summary>A library archive that holds models, as the server's mirror downloads it: the pin's url and content hash.</summary>
internal sealed record ModelArchive(string Id, string Url, string ContentSha256);

/// <summary>
/// One model of the mirror (#876, D29). <see cref="Id"/> is what a footprint's <c>model.sha256</c> says and what the server
/// serves it by: LibrePCB's, the SHA-256 of the file (64 hex digits); KiCad's, the file's git blob id at the pinned commit
/// (40 hex digits). <see cref="Archive"/> names a <see cref="ModelArchive"/> (LibrePCB; "" for KiCad), <see cref="Path"/> the file in
/// the archive or in kicad-packages3D. <see cref="Eager"/>: fetched at the first boot, and not on first use.
/// </summary>
internal sealed record ModelEntry(string Id, string Source, string Archive, string Path, long Size, bool Eager);

/// <summary>
/// <c>models.json.gz</c>, beside the packs: everything the server's mirror needs to fetch and check the models. The packs name a
/// model by id; this says where to get it. Built with the packs, so a pin that changes changes both, and the packs' check that
/// every model resolves holds for what the mirror will ask for.
/// </summary>
internal sealed class ModelManifest
{
    /// <summary>The commit of kicad-packages3D the KiCad ids were read at (the tag the footprints are pinned to, 10.0.9).</summary>
    public string KicadCommit { get; set; } = "";

    /// <summary>The raw-file url of kicad-packages3D at that commit, <c>{path}</c> to be replaced by the model's path.</summary>
    public string KicadRaw { get; set; } = "";

    public List<ModelArchive> Archives { get; set; } = [];
    public List<ModelEntry> Models { get; set; } = [];
}

/// <summary>
/// The 3D models the footprints name (#876, D11, D29): each LibrePCB model is found in its library's archive and its SHA-256 and
/// size recorded; each KiCad model is found in kicad-packages3D at the pinned commit and its git blob id recorded. A LibrePCB model
/// that is not in its archive fails the build (the archive is pinned, so that is a reader's fault); a KiCad model that kicad-packages3D
/// does not have (a footprint of the footprints repository that names a model its sibling repository lacks) is left off its
/// footprint and listed in the report, which is upstream's to fix, not ours.
/// </summary>
internal static class PackModels
{
    /// <summary>The tag the KiCad pins are at, and the commit of kicad-packages3D that tag names (GitLab, 2026-12-17).</summary>
    public const string KicadVersion = "10.0.9";

    public const string KicadCommit = "706ebf838bc436fbfd8ff19ad9da44e89574bc11";

    private const string KicadProject = "kicad%2Flibraries%2Fkicad-packages3D";
    private const string KicadRawTemplate = "https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/" + KicadCommit + "/{path}";

    /// <summary>
    /// KiCad's footprint libraries of the standard families (D31: chips, SOT, SOD, SO, QFN and QFP, DIP, TO, headers, LEDs, diodes,
    /// fuses, inductors): the models of their footprints are fetched at the first boot, the others on first use.
    /// </summary>
    public static readonly HashSet<string> EagerKicadLibraries = new(StringComparer.Ordinal)
    {
        "Resistor_SMD", "Capacitor_SMD", "Inductor_SMD", "Inductor_THT", "LED_SMD", "LED_THT", "Diode_SMD", "Fuse",
        "Package_DFN_QFN", "Package_SO", "Package_DIP", "Package_QFP", "Package_TO_SOT_SMD", "Package_TO_SOT_THT",
        "Connector_PinHeader_2.54mm", "Connector_PinSocket_2.54mm",
    };

    public static async Task<ModelManifest> ResolveAsync(
        IReadOnlyList<SourcedLibrary> libraries,
        IReadOnlyDictionary<Pin, string> archives,
        BuildOptions options,
        PackReport report,
        CancellationToken cancellationToken)
    {
        var manifest = new ModelManifest { KicadCommit = KicadCommit, KicadRaw = KicadRawTemplate };
        var entries = new Dictionary<string, ModelEntry>(StringComparer.Ordinal);
        var failures = new List<string>();

        ResolveLibrepcb(libraries, archives, manifest, entries, failures);
        await ResolveKicadAsync(libraries, options, manifest, entries, report, cancellationToken);

        if (failures.Count > 0)
            throw new PackBuildException(string.Join(Environment.NewLine, failures.Take(50).Append($"{failures.Count} models do not resolve.")));

        manifest.Models = [.. entries.Values.OrderBy(entry => entry.Id, StringComparer.Ordinal)];
        report.Models = manifest.Models.Count;
        report.ModelBytes = manifest.Models.Sum(entry => entry.Size);
        return manifest;
    }

    /// <summary>
    /// The models of the parts panel's Basics are fetched at the first boot too, whichever library they are from: what stands on the panel is
    /// placed at a click, with no model to wait for (docs/mercator_command_ui_PRD.md D54).
    /// </summary>
    public static void FetchFirst(ModelManifest manifest, PackedBasics basics)
    {
        var ids = basics.Footprints.Select(footprint => footprint.Part.model?.sha256).OfType<string>().ToHashSet(StringComparer.Ordinal);
        manifest.Models = [.. manifest.Models.Select(model => ids.Contains(model.Id) ? model with { Eager = true } : model)];
    }

    private static void ResolveLibrepcb(
        IReadOnlyList<SourcedLibrary> libraries,
        IReadOnlyDictionary<Pin, string> archives,
        ModelManifest manifest,
        Dictionary<string, ModelEntry> entries,
        List<string> failures)
    {
        foreach (var library in libraries.Where(library => library.Library.source == LibrepcbPacks.Source))
        {
            var footprints = library.Library.footprints.Where(footprint => footprint.model is not null).ToList();
            if (footprints.Count == 0)
                continue;
            if (library.Pin is not { } pin)
                throw new PackBuildException($"librepcb {library.Library.name}: no pin for the library that names models.");

            using var zip = ZipFile.OpenRead(archives[pin]);
            var files = new Dictionary<string, ZipArchiveEntry>(StringComparer.Ordinal);
            foreach (var entry in zip.Entries)
                files.TryAdd(Archives.RelativePath(entry), entry);

            var hashed = new Dictionary<string, (string Sha256, long Size)>(StringComparer.Ordinal);
            foreach (var footprint in footprints)
            {
                var model = footprint.model!;
                if (!hashed.TryGetValue(model.path, out var known))
                {
                    if (!files.TryGetValue(model.path, out var file))
                    {
                        failures.Add($"librepcb {library.Library.name}:{footprint.name}: the model {model.path} is not in the archive {pin.Id}.");
                        continue;
                    }

                    using var content = file.Open();
                    hashed[model.path] = known = (Convert.ToHexStringLower(SHA256.HashData(content)), file.Length);
                }

                model.sha256 = known.Sha256;
                if (manifest.Archives.TrueForAll(archive => archive.Id != pin.Id))
                    manifest.Archives.Add(new ModelArchive(pin.Id, pin.Url, pin.Sha256));
                entries.TryAdd(known.Sha256, new ModelEntry(known.Sha256, LibrepcbPacks.Source, pin.Id, model.path, known.Size, Eager: true));
            }
        }
    }

    private static async Task ResolveKicadAsync(
        IReadOnlyList<SourcedLibrary> libraries,
        BuildOptions options,
        ModelManifest manifest,
        Dictionary<string, ModelEntry> entries,
        PackReport report,
        CancellationToken cancellationToken)
    {
        var wanted = libraries
            .Where(library => library.Library.source == KicadPacks.Source)
            .SelectMany(library => library.Library.footprints.Where(footprint => footprint.model is not null).Select(footprint => (Library: library.Library.name, Footprint: footprint)))
            .ToList();
        if (wanted.Count == 0)
            return;

        using var http = Archives.CreateClient();
        var trees = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
        foreach (var folder in wanted.Select(item => FolderOf(item.Footprint.model!.path)).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal))
            trees[folder] = await TreeAsync(folder, options.Cache, http, cancellationToken);

        foreach (var (library, footprint) in wanted)
        {
            var model = footprint.model!;
            var blobs = trees[FolderOf(model.path)];
            var name = model.path[(model.path.LastIndexOf('/') + 1)..];
            if (!blobs.TryGetValue(name, out var blob))
            {
                report.ModelsMissing.Add($"kicad {library}:{footprint.name}: {model.path} is not in kicad-packages3D {KicadVersion}.");
                footprint.model = null;
                continue;
            }

            model.sha256 = blob;
            var eager = EagerKicadLibraries.Contains(library);
            entries[blob] = entries.TryGetValue(blob, out var had)
                ? had with { Eager = had.Eager || eager }
                : new ModelEntry(blob, KicadPacks.Source, "", model.path, 0, eager);
        }
    }

    private static string FolderOf(string path) => path[..path.IndexOf('/')];

    /// <summary>
    /// The blob ids of the files of one <c>*.3dshapes</c> folder at the pinned commit, by file name, from GitLab's tree API. Kept in the
    /// cache, so a build reads it once. (The archive of kicad-packages3D is several GB: this is a few hundred requests of a few KB.) Not
    /// held back by <c>--offline</c>, which is the archives': the image's packs stage runs the builder with it.
    /// </summary>
    private static async Task<Dictionary<string, string>> TreeAsync(string folder, string cache, HttpClient http, CancellationToken cancellationToken)
    {
        var file = Path.Combine(cache, $"kicad-packages3D-{KicadCommit}", $"{folder}.json");
        if (File.Exists(file))
            return JsonSerializer.Deserialize<Dictionary<string, string>>(await File.ReadAllTextAsync(file, cancellationToken)) ?? [];

        Console.WriteLine($"Reading kicad-packages3D {KicadVersion}: {folder}");
        var blobs = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var page = 1; page > 0;)
        {
            var url = $"https://gitlab.com/api/v4/projects/{KicadProject}/repository/tree?ref={KicadCommit}&path={Uri.EscapeDataString(folder)}&per_page=100&page={page}";
            using var response = await GetWithRetryAsync(http, url, cancellationToken);
            if (response.StatusCode == HttpStatusCode.NotFound)
                break;
            var items = await JsonSerializer.DeserializeAsync<List<TreeItem>>(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken) ?? [];
            foreach (var item in items.Where(item => item.Type == "blob"))
                blobs[item.Name] = item.Id;
            page = int.TryParse(response.Headers.TryGetValues("X-Next-Page", out var next) ? next.FirstOrDefault() : null, out var n) ? n : 0;
        }

        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        await File.WriteAllTextAsync(file, JsonSerializer.Serialize(blobs), cancellationToken);
        return blobs;
    }

    private static async Task<HttpResponseMessage> GetWithRetryAsync(HttpClient http, string url, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var response = await http.GetAsync(url, cancellationToken);
                if (response.StatusCode == HttpStatusCode.TooManyRequests && attempt < 6)
                {
                    response.Dispose();
                    await Task.Delay(TimeSpan.FromSeconds(10 * attempt), cancellationToken);
                    continue;
                }

                // A folder kicad-packages3D does not have is an answer (its footprints' models are then missing), not a failure.
                return response.StatusCode == HttpStatusCode.NotFound ? response : response.EnsureSuccessStatusCode();
            }
            catch (HttpRequestException exception) when (attempt < 4)
            {
                Console.WriteLine($"{url}: {exception.Message}; again.");
                await Task.Delay(TimeSpan.FromSeconds(3 * attempt), cancellationToken);
            }
            catch (HttpRequestException exception)
            {
                throw new PackBuildException($"{url}: {exception.Message}");
            }
        }
    }

    private sealed record TreeItem([property: JsonPropertyName("id")] string Id, [property: JsonPropertyName("name")] string Name, [property: JsonPropertyName("type")] string Type);
}

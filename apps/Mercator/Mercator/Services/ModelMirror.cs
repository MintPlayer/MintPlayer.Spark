using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Channels;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;

namespace Mercator.Services;

/// <summary>
/// Where the 3D-model mirror keeps its files and how it behaves (#876, D29), from <c>Mercator:Models</c>. The models are a copy of
/// what LibrePCB and KiCad publish: rebuildable, so on a volume of their own (never backed up), like the tiles.
/// </summary>
public sealed class MercatorModelOptions
{
    /// <summary>The folder. Unset, there is no mirror: the models are never fetched and a copy of a part is made with the generated body.</summary>
    public string? Root { get; set; }

    /// <summary>The mirror stops downloading, and says so, when the disk where it keeps the models has less free than this.</summary>
    public long MinFreeBytes { get; set; } = 1L * 1024 * 1024 * 1024;

    /// <summary>Whether the first boot fetches LibrePCB's models and KiCad's standard families' (D29, D31). Off, every model is fetched on first use.</summary>
    public bool Eager { get; set; } = true;

    /// <summary>After a download failed, how long the model is answered as unavailable before it is tried again.</summary>
    public TimeSpan RetryAfter { get; set; } = TimeSpan.FromMinutes(5);
}

/// <summary>A library archive that holds models, as <c>models.json.gz</c> lists it: the pin's url and content hash.</summary>
public sealed record MirrorArchive(string Id, string Url, string ContentSha256);

/// <summary>
/// One model: its id (LibrePCB's, the SHA-256 of the file; KiCad's, the git blob id of the file at the pinned commit), where to get
/// it (the archive and the path in it; for KiCad, the path in kicad-packages3D) and whether the first boot fetches it.
/// </summary>
public sealed record MirrorModel(string Id, string Source, string Archive, string Path, long Size, bool Eager);

/// <summary><c>models.json.gz</c>, which the pack build writes beside the packs (Mercator.Pcb.Packs, <c>PackModels</c>).</summary>
public sealed class MirrorManifest
{
    public string KicadCommit { get; set; } = "";

    /// <summary>The raw-file url of kicad-packages3D at the commit, with <c>{path}</c> for the model's path.</summary>
    public string KicadRaw { get; set; } = "";

    public List<MirrorArchive> Archives { get; set; } = [];
    public List<MirrorModel> Models { get; set; } = [];
}

/// <summary>The models the packs name, read once from <c>packs/models.json.gz</c>. No file: no models.</summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class ModelCatalogue
{
    [Inject] private readonly IOptions<MercatorPcbPacks> packs;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly Lock gate = new();
    private (MirrorManifest Manifest, Dictionary<string, MirrorModel> ById)? loaded;

    public MirrorManifest Manifest => Load().Manifest;

    public MirrorModel? Get(string id) => Load().ById.GetValueOrDefault(id);

    private (MirrorManifest Manifest, Dictionary<string, MirrorModel> ById) Load()
    {
        if (loaded is { } read) return read;
        lock (gate) return (loaded ??= Read(packs.Value.Folder)).Value;
    }

    private static (MirrorManifest, Dictionary<string, MirrorModel>)? Read(string? folder)
    {
        MirrorManifest manifest = new();
        var path = folder is null ? null : Path.Combine(folder, "models.json.gz");
        if (path is not null && File.Exists(path))
        {
            using var file = File.OpenRead(path);
            using var unzipped = new GZipStream(file, CompressionMode.Decompress);
            manifest = JsonSerializer.Deserialize<MirrorManifest>(unzipped, Json) ?? new MirrorManifest();
        }

        return (manifest, manifest.Models.GroupBy(model => model.Id, StringComparer.Ordinal).ToDictionary(group => group.Key, group => group.First(), StringComparer.Ordinal));
    }
}

/// <summary>What the mirror can say of a model.</summary>
public enum ModelState
{
    /// <summary>The file is on the disk, verified.</summary>
    Ready,

    /// <summary>The mirror has it queued or is fetching it, or its first boot has not reached it yet: ask again.</summary>
    Downloading,

    /// <summary>No model of that id is in the packs.</summary>
    NotFound,

    /// <summary>The mirror cannot get it: no folder, a full disk, or the download failed (it is tried again later).</summary>
    Unavailable,
}

/// <summary>Downloads a file. Apart so a test brings the bytes itself.</summary>
public interface IModelDownloader
{
    Task DownloadAsync(string url, string file, CancellationToken cancellationToken);
}

[Register(typeof(IModelDownloader), ServiceLifetime.Singleton)]
public sealed class HttpModelDownloader : IModelDownloader
{
    private static readonly HttpClient Http = Create();

    private static HttpClient Create()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Mercator-model-mirror");
        return http;
    }

    public async Task DownloadAsync(string url, string file, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
                response.EnsureSuccessStatusCode();
                await using var body = await response.Content.ReadAsStreamAsync(cancellationToken);
                await using var target = File.Create(file);
                await body.CopyToAsync(target, cancellationToken);
                return;
            }
            catch (HttpRequestException) when (attempt < 3)
            {
                await Task.Delay(TimeSpan.FromSeconds(2 * attempt), cancellationToken);
            }
        }
    }
}

/// <summary>
/// The 3D models on disk (#876, D29): <c>{root}/{id}.step</c>, every file verified before it is moved in, and the state of each model
/// for the endpoint. Like <see cref="TileStore"/>, a regenerable copy: a missing file means "fetch it". Nothing here throws for a
/// folder that is missing or read-only; the mirror is then simply unavailable.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class ModelStore
{
    [Inject] private readonly IOptions<MercatorModelOptions> options;
    [Inject] private readonly ModelCatalogue catalogue;
    [Inject] private readonly ITileDisk disk;
    [Inject] private readonly TimeProvider clock;

    [GeneratedRegex("^([0-9a-f]{64}|[0-9a-f]{40})$")]
    private static partial Regex IdShape();

    private readonly Channel<string> lazy = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true });
    private readonly ConcurrentDictionary<string, byte> queued = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, DateTimeOffset> failed = new(StringComparer.Ordinal);
    private volatile bool usable;
    private volatile bool eagerDone;
    private volatile string? stopped;

    public MercatorModelOptions Options => options.Value;
    public ModelCatalogue Catalogue => catalogue;

    /// <summary>The folder, or null when none is configured.</summary>
    public string? Root => options.Value.Root is { Length: > 0 } root ? Path.GetFullPath(root) : null;

    public string WorkRoot => Path.Combine(Root ?? Path.GetTempPath(), ".work");

    /// <summary>Whether the folder exists (made when it did not) and can be written to.</summary>
    public bool Usable => usable;

    /// <summary>Why the mirror stopped downloading (<c>nospace</c>), or null.</summary>
    public string? StoppedReason => stopped;

    public bool EagerDone => eagerDone;

    internal ChannelReader<string> LazyReader => lazy.Reader;

    public static bool IsValidId(string id) => IdShape().IsMatch(id);

    public string? PathOf(string id) => Root is { } root && IsValidId(id) ? Path.Combine(root, id + ".step") : null;

    /// <summary>Makes the folder and writes a file into it. False, and nothing else, when that cannot be done.</summary>
    public bool Prepare()
    {
        try
        {
            if (Root is not { } root) return usable = false;
            Directory.CreateDirectory(root);
            if (Directory.Exists(WorkRoot)) Directory.Delete(WorkRoot, recursive: true);
            Directory.CreateDirectory(WorkRoot);
            var probe = Path.Combine(WorkRoot, "probe");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return usable = true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            LastPrepareError = ex.Message;
            return usable = false;
        }
    }

    public string? LastPrepareError { get; private set; }

    public void EagerFinished() => eagerDone = true;

    public void Stop(string reason) => stopped = reason;

    public long FreeBytes() => Root is { } root ? disk.FreeBytes(root) : 0;

    /// <summary>Whether a download of <paramref name="needBytes"/> may start: the floor, and room for what it brings.</summary>
    public bool HasRoom(long needBytes) => FreeBytes() >= options.Value.MinFreeBytes + needBytes;

    public bool IsStored(string id) => PathOf(id) is { } path && File.Exists(path);

    public void MarkFailed(string id)
    {
        failed[id] = clock.GetUtcNow();
        queued.TryRemove(id, out _);
    }

    public void MarkStored(string id)
    {
        failed.TryRemove(id, out _);
        queued.TryRemove(id, out _);
    }

    /// <summary>
    /// What the mirror can say of a model now. A KiCad model that is not on the disk is queued here (the first request is what
    /// fetches it); one the first boot has yet to reach, and every LibrePCB model before the first boot has finished, is "downloading".
    /// </summary>
    public ModelState StateOf(string id)
    {
        if (!IsValidId(id) || catalogue.Get(id) is not { } model) return ModelState.NotFound;
        if (IsStored(id)) return ModelState.Ready;
        if (!usable || stopped is not null) return ModelState.Unavailable;
        if (failed.TryGetValue(id, out var at) && clock.GetUtcNow() - at < options.Value.RetryAfter) return ModelState.Unavailable;

        if (model.Source == "librepcb")
            return eagerDone ? ModelState.Unavailable : ModelState.Downloading;
        if (model.Eager && options.Value.Eager && !eagerDone)
            return ModelState.Downloading;

        if (queued.TryAdd(id, 0))
            lazy.Writer.TryWrite(id);
        return ModelState.Downloading;
    }

    /// <summary>The ids this mirror still lacks, as the first boot fetches them.</summary>
    public IEnumerable<MirrorModel> Missing(bool eagerOnly) =>
        catalogue.Manifest.Models.Where(model => (!eagerOnly || model.Eager) && !IsStored(model.Id));
}

/// <summary>
/// Fills <see cref="ModelStore"/> (#876, D29, D31). At the first boot it fetches LibrePCB's models (the pinned archives, whose content
/// hash is checked as the pack build checks it, then each STEP file against its SHA-256) and KiCad's standard families' (each file
/// against its git blob id at the pinned commit); afterwards, and between files, KiCad's other models when a copy first asks for one.
/// Every file is verified before it is moved in, a failure leaves the file absent and is tried again after
/// <see cref="MercatorModelOptions.RetryAfter"/>, and a disk below <see cref="MercatorModelOptions.MinFreeBytes"/> stops the downloads
/// and says so. A folder that is missing or read-only is a log line, not a crash.
/// </summary>
public sealed partial class ModelMirror : BackgroundService
{
    [Inject] private readonly ModelStore store;
    [Inject] private readonly IModelDownloader downloader;
    [Inject] private readonly ILogger<ModelMirror> logger;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await Task.Yield();
        try
        {
            if (store.Root is null)
            {
                logger.LogInformation("Mercator:Models:Root is not set: the 3D models are not mirrored, and a part is copied with its generated body.");
                return;
            }

            if (!store.Prepare())
            {
                logger.LogWarning("The 3D model folder {Root} cannot be used ({Error}): the models are not mirrored.", store.Root, store.LastPrepareError);
                return;
            }

            if (store.Catalogue.Manifest.Models.Count == 0)
            {
                logger.LogInformation("The packs name no 3D models (no models.json.gz): nothing to mirror.");
                return;
            }

            if (store.Options.Eager)
                await RunEagerAsync(stoppingToken);
            store.EagerFinished();

            await foreach (var id in store.LazyReader.ReadAllAsync(stoppingToken))
                await FetchOneAsync(id, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "The 3D model mirror stopped.");
            store.Stop("error");
        }
    }

    /// <summary>The first boot's work (also what a test runs): LibrePCB's models, then KiCad's eager ones. Public so a test needs no host.</summary>
    public async Task RunEagerAsync(CancellationToken cancellationToken)
    {
        var missing = store.Missing(eagerOnly: true).ToList();
        logger.LogInformation("3D model mirror: {Count} models to fetch.", missing.Count);

        var manifest = store.Catalogue.Manifest;
        foreach (var archive in manifest.Archives)
        {
            var wanted = missing.Where(model => model.Source == "librepcb" && model.Archive == archive.Id).ToList();
            if (wanted.Count == 0) continue;
            if (store.StoppedReason is not null) return;
            await FetchArchiveAsync(archive, wanted, cancellationToken);
            await DrainLazyAsync(cancellationToken);
        }

        foreach (var model in missing.Where(model => model.Source == "kicad"))
        {
            if (store.StoppedReason is not null) return;
            if (!store.IsStored(model.Id))
                await FetchKicadAsync(model, cancellationToken);
            await DrainLazyAsync(cancellationToken);
        }
    }

    /// <summary>Fetches what a copy asked for during the first boot, so a copy does not wait behind gigabytes.</summary>
    private async Task DrainLazyAsync(CancellationToken cancellationToken)
    {
        while (store.LazyReader.TryRead(out var id))
            await FetchOneAsync(id, cancellationToken);
    }

    public async Task FetchOneAsync(string id, CancellationToken cancellationToken)
    {
        if (store.StoppedReason is not null || store.Catalogue.Get(id) is not { } model || store.IsStored(id))
        {
            store.MarkStored(id);
            return;
        }

        if (model.Source == "kicad")
            await FetchKicadAsync(model, cancellationToken);
        else
            store.MarkFailed(id);
    }

    private async Task FetchArchiveAsync(MirrorArchive archive, List<MirrorModel> wanted, CancellationToken cancellationToken)
    {
        // The archive is a scratch file: the room it takes is checked first, and it is deleted whatever happens.
        if (!store.HasRoom(256L * 1024 * 1024))
        {
            Full();
            return;
        }

        var file = Path.Combine(store.WorkRoot, $"{archive.ContentSha256}.zip");
        try
        {
            await downloader.DownloadAsync(archive.Url, file, cancellationToken);
            var actual = ContentHash(file);
            if (!string.Equals(actual, archive.ContentSha256, StringComparison.Ordinal))
            {
                logger.LogError("3D models: the archive {Archive} has the content hash {Actual}, not the pinned {Pinned}; its models are not stored.", archive.Id, actual, archive.ContentSha256);
                foreach (var model in wanted) store.MarkFailed(model.Id);
                return;
            }

            using var zip = ZipFile.OpenRead(file);
            var entries = zip.Entries.ToDictionary(RelativePath, entry => entry, StringComparer.Ordinal);
            foreach (var model in wanted)
            {
                if (store.StoppedReason is not null) return;
                if (!entries.TryGetValue(model.Path, out var entry) || !store.HasRoom(entry.Length))
                {
                    if (entry is not null) Full();
                    else store.MarkFailed(model.Id);
                    continue;
                }

                var temp = Path.Combine(store.WorkRoot, Guid.NewGuid().ToString("N"));
                try
                {
                    await using (var source = entry.Open())
                    await using (var target = File.Create(temp))
                        await source.CopyToAsync(target, cancellationToken);
                    Store(model, temp, Sha256Of(temp));
                }
                finally
                {
                    File.Delete(temp);
                }
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or InvalidDataException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "3D models: the archive {Archive} could not be fetched; its models are tried again later.", archive.Id);
            foreach (var model in wanted) store.MarkFailed(model.Id);
        }
        finally
        {
            File.Delete(file);
        }
    }

    private async Task FetchKicadAsync(MirrorModel model, CancellationToken cancellationToken)
    {
        if (!store.HasRoom(8L * 1024 * 1024))
        {
            Full();
            return;
        }

        var temp = Path.Combine(store.WorkRoot, Guid.NewGuid().ToString("N"));
        try
        {
            var path = string.Join('/', model.Path.Split('/').Select(Uri.EscapeDataString));
            await downloader.DownloadAsync(store.Catalogue.Manifest.KicadRaw.Replace("{path}", path, StringComparison.Ordinal), temp, cancellationToken);
            Store(model, temp, GitBlobId(temp));
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "3D models: {Path} could not be fetched; it is tried again later.", model.Path);
            store.MarkFailed(model.Id);
        }
        finally
        {
            File.Delete(temp);
        }
    }

    /// <summary>Moves a verified file in; a file whose hash is not the id's is never stored.</summary>
    private void Store(MirrorModel model, string temp, string actual)
    {
        if (!string.Equals(actual, model.Id, StringComparison.Ordinal))
        {
            logger.LogError("3D models: {Path} hashes to {Actual}, not {Id}; it is not stored.", model.Path, actual, model.Id);
            store.MarkFailed(model.Id);
            return;
        }

        File.Move(temp, store.PathOf(model.Id)!, overwrite: true);
        store.MarkStored(model.Id);
    }

    private void Full()
    {
        if (store.StoppedReason is not null) return;
        store.Stop("nospace");
        logger.LogError("The 3D model mirror stopped: the disk of {Root} has {Free} bytes free, under the floor of {Floor}. Free some space; the mirror continues at the next start.",
            store.Root, store.FreeBytes(), store.Options.MinFreeBytes);
    }

    private static string Sha256Of(string file)
    {
        using var stream = File.OpenRead(file);
        return Convert.ToHexStringLower(SHA256.HashData(stream));
    }

    /// <summary>The id git gives a file: the SHA-1 of "blob &lt;length&gt;\0" and its bytes (what GitLab's tree lists).</summary>
    public static string GitBlobId(string file)
    {
        using var stream = File.OpenRead(file);
        using var sha1 = IncrementalHash.CreateHash(HashAlgorithmName.SHA1);
        sha1.AppendData(Encoding.ASCII.GetBytes($"blob {stream.Length}\0"));
        var buffer = new byte[81920];
        int read;
        while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
            sha1.AppendData(buffer.AsSpan(0, read));
        return Convert.ToHexStringLower(sha1.GetHashAndReset());
    }

    private static string RelativePath(ZipArchiveEntry entry)
    {
        var slash = entry.FullName.IndexOf('/');
        return slash < 0 ? "" : entry.FullName[(slash + 1)..];
    }

    /// <summary>
    /// The SHA-256 of an archive's content, as the pack build computes it (<c>Archives.ContentHash</c>): the lines <c>sha256sum</c> would print
    /// for every file below the archive's one top folder, sorted by path, as "&lt;sha256&gt;  &lt;path&gt;\n".
    /// </summary>
    public static string ContentHash(string archive)
    {
        using var zip = ZipFile.OpenRead(archive);
        var lines = new List<(string Path, string Line)>();
        foreach (var entry in zip.Entries)
        {
            var path = RelativePath(entry);
            if (path.Length == 0 || entry.FullName.EndsWith('/')) continue;
            using var content = entry.Open();
            lines.Add((path, $"{Convert.ToHexStringLower(SHA256.HashData(content))}  {path}\n"));
        }

        var manifest = string.Concat(lines.OrderBy(line => line.Path, StringComparer.Ordinal).Select(line => line.Line));
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(manifest)));
    }
}

using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Files.Images.Tiles;

namespace Mercator.Services;

/// <summary>How much free space the disk of a path has. Apart so a test can say the disk is full.</summary>
public interface ITileDisk
{
    long FreeBytes(string path);
}

/// <summary>
/// The free space of the volume a path is on. The operating system's own answer (statfs on Linux), by the longest mount that
/// holds the path, so a folder on a mounted volume is asked about that volume and not the root disk.
/// </summary>
[Register(typeof(ITileDisk), ServiceLifetime.Singleton)]
public sealed class DriveInfoTileDisk : ITileDisk
{
    public long FreeBytes(string path)
    {
        var full = Path.GetFullPath(path);
        DriveInfo? best = null;
        foreach (var drive in DriveInfo.GetDrives())
        {
            try
            {
                var root = drive.RootDirectory.FullName;
                if (full.StartsWith(root, StringComparison.OrdinalIgnoreCase) && (best is null || root.Length > best.RootDirectory.FullName.Length))
                    best = drive;
            }
            catch (IOException)
            {
            }
        }
        return best?.AvailableFreeSpace ?? long.MaxValue;
    }
}

/// <summary>The states of a tile job, as the client reads them.</summary>
public static class TileStates
{
    public const string None = "none";
    public const string Queued = "queued";
    public const string Running = "running";
    public const string Ready = "ready";
    public const string Failed = "failed";
    public const string Unsupported = "unsupported";
    public const string TooLarge = "toolarge";
    public const string NotAPicture = "notapicture";
    public const string Small = "small";
    public const string NoSpace = "nospace";
    public const string NoSuchPage = "nosuchpage";
}

/// <summary>One level of a pyramid as the client needs it: <c>scale</c> is 1 for the full size, 2 for half, 4 for a quarter.</summary>
public sealed record TileLevelInfo(int Level, int Scale, int Width, int Height, int Columns, int Rows);

/// <summary>
/// What is known of the tiles of one page of a file (the file's one picture, or a PDF's page): the manifest file next to the
/// tiles. Written atomically, so a reader never sees half of it.
/// </summary>
public sealed class TileManifest
{
    public string State { get; set; } = TileStates.Queued;
    public string? Reason { get; set; }
    public int Page { get; set; } = 1;

    /// <summary>The picture's size in pixels; 0 until it is known.</summary>
    public int Width { get; set; }
    public int Height { get; set; }
    public int TileSize { get; set; }
    public string Format { get; set; } = "image/webp";
    public List<TileLevelInfo> Levels { get; set; } = [];

    /// <summary>Progress: the rows of the full-size level read, of the rows it has; and the tiles written, of all.</summary>
    public int RowsRead { get; set; }
    public int Rows { get; set; }
    public int TilesWritten { get; set; }
    public int TilesTotal { get; set; }

    /// <summary>0 to 1, the fraction of rows read.</summary>
    public double Progress => State == TileStates.Ready ? 1 : Rows == 0 ? 0 : Math.Min(1, (double)RowsRead / Rows);

    /// <summary>
    /// The EXIF orientation (1 to 8) of a JPEG or TIFF. The tiles and <see cref="Width"/> and <see cref="Height"/> are as stored; a
    /// viewer shows the picture turned by this value (5 to 8 swap its width and height). 1 for anything else.
    /// </summary>
    public int Orientation { get; set; } = 1;

    /// <summary>For a PDF page: where the picture lies on the page, in the page's units.</summary>
    public PdfPicturePlacement? Placement { get; set; }

    /// <summary>For a PDF: its number of pages.</summary>
    public int? Pages { get; set; }

    /// <summary>The tiles' bytes on disk when ready.</summary>
    public long TileBytes { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>
/// The tiles on disk (annotation PRD D27): <c>{root}/{drawing key}/{file key}/{page}/{level}/{x}_{y}.webp</c> and a
/// <c>manifest.json</c> beside the levels. They are a regenerable copy, so nothing here is authoritative: a missing tile or
/// manifest means "make them". A <c>.opened</c> marker in the drawing's folder is touched when the drawing is opened; the
/// sweep deletes a folder whose marker is older than the option's days.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class TileStore
{
    [Inject] private readonly IOptions<MercatorTileOptions> options;
    [Inject] private readonly ITileDisk disk;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly ConcurrentDictionary<string, DateTime> touched = new(StringComparer.Ordinal);

    [GeneratedRegex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")]
    private static partial Regex DrawingKeyShape();

    [GeneratedRegex("^[0-9a-f]{32}$")]
    private static partial Regex FileKeyShape();

    public MercatorTileOptions Options => options.Value;

    public string Root
    {
        get
        {
            var root = options.Value.Root is { Length: > 0 } configured ? configured : Path.Combine(Path.GetTempPath(), "mercator-tiles");
            return Path.GetFullPath(root);
        }
    }

    /// <summary>The scratch folder of the job in progress: a file's bytes copied out of the store.</summary>
    public string WorkRoot => Path.Combine(Root, ".work");

    public long FreeBytes()
    {
        Directory.CreateDirectory(Root);
        return disk.FreeBytes(Root);
    }

    /// <summary>Whether a job of <paramref name="needBytes"/> may start: the floor, and room for what it makes.</summary>
    public bool HasRoom(long needBytes) => FreeBytes() >= options.Value.MinFreeBytes + needBytes;

    // Every part of a path is checked against its shape, so a request can name nothing outside the root.
    private string DrawingDir(string drawingKey)
    {
        if (!DrawingKeyShape().IsMatch(drawingKey)) throw new ArgumentException("Not a drawing key.", nameof(drawingKey));
        return Path.Combine(Root, drawingKey);
    }

    public string PageDir(string drawingKey, string fileKey, int page)
    {
        if (!FileKeyShape().IsMatch(fileKey) || page is < 1 or > 99_999) throw new ArgumentException("Not a file or a page.");
        return Path.Combine(DrawingDir(drawingKey), fileKey, page.ToString(CultureInfo.InvariantCulture));
    }

    public string TilePath(string drawingKey, string fileKey, int page, int level, int x, int y)
    {
        if (level is < 0 or > 40 || x < 0 || y < 0) throw new ArgumentException("Not a tile.");
        return Path.Combine(PageDir(drawingKey, fileKey, page), level.ToString(CultureInfo.InvariantCulture), $"{x.ToString(CultureInfo.InvariantCulture)}_{y.ToString(CultureInfo.InvariantCulture)}.webp");
    }

    public TileManifest? ReadManifest(string drawingKey, string fileKey, int page)
    {
        var path = Path.Combine(PageDir(drawingKey, fileKey, page), "manifest.json");
        try
        {
            return File.Exists(path) ? JsonSerializer.Deserialize<TileManifest>(File.ReadAllBytes(path), Json) : null;
        }
        catch (Exception ex) when (ex is IOException or JsonException)
        {
            // Half-written or damaged: the tiles are made again.
            return null;
        }
    }

    public void WriteManifest(string drawingKey, string fileKey, TileManifest manifest)
    {
        var dir = PageDir(drawingKey, fileKey, manifest.Page);
        Directory.CreateDirectory(dir);
        manifest.UpdatedAt = DateTimeOffset.UtcNow;
        var temp = Path.Combine(dir, $"manifest.{Guid.NewGuid():N}.tmp");
        File.WriteAllBytes(temp, JsonSerializer.SerializeToUtf8Bytes(manifest, Json));
        File.Move(temp, Path.Combine(dir, "manifest.json"), overwrite: true);
        MarkOpened(drawingKey, force: false);
    }

    /// <summary>Opens a finished tile for reading, or null when it is not there.</summary>
    public FileStream? OpenTile(string drawingKey, string fileKey, int page, int level, int x, int y)
    {
        try
        {
            return new FileStream(TilePath(drawingKey, fileKey, page, level, x, y), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 4096, useAsync: true);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
    }

    public bool TileExists(string drawingKey, string fileKey, int page, int level, int x, int y)
        => File.Exists(TilePath(drawingKey, fileKey, page, level, x, y));

    /// <summary>Writes a tile under a temporary name and moves it into place, so a reader never sees half of one.</summary>
    public async ValueTask WriteTileAsync(string drawingKey, string fileKey, int page, TileId tile, ReadOnlyMemory<byte> webp, CancellationToken ct)
    {
        var path = TilePath(drawingKey, fileKey, page, tile.Level, tile.X, tile.Y);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        await File.WriteAllBytesAsync(temp, webp, ct);
        File.Move(temp, path, overwrite: true);
    }

    /// <summary>Removes the levels of a page and leaves its manifest (a job starts from nothing).</summary>
    public void ClearTiles(string drawingKey, string fileKey, int page)
    {
        var dir = PageDir(drawingKey, fileKey, page);
        if (!Directory.Exists(dir)) return;
        foreach (var sub in Directory.EnumerateDirectories(dir)) TryDelete(sub);
    }

    public void DeletePage(string drawingKey, string fileKey, int page) => TryDelete(PageDir(drawingKey, fileKey, page));

    // How many times a file's tiles, or a whole drawing's, were removed in this process. A job that is running when its file or
    // drawing is deleted sees the count change and stops, so it does not write tiles for something that is gone.
    private readonly ConcurrentDictionary<string, long> removals = new(StringComparer.Ordinal);

    public long Removals(string drawingKey, string fileKey)
        => removals.GetValueOrDefault(drawingKey) + removals.GetValueOrDefault(drawingKey + "/" + fileKey);

    private void Removed(string key) => removals.AddOrUpdate(key, 1, (_, n) => n + 1);

    public void DeleteFile(string drawingKey, string fileKey)
    {
        if (!FileKeyShape().IsMatch(fileKey)) return;
        Removed(drawingKey + "/" + fileKey);
        TryDelete(Path.Combine(DrawingDir(drawingKey), fileKey));
    }

    /// <summary>Removes what a stopped job left of a file's tiles, without counting as a deletion.</summary>
    public void CleanFile(string drawingKey, string fileKey)
    {
        if (FileKeyShape().IsMatch(fileKey)) TryDelete(Path.Combine(DrawingDir(drawingKey), fileKey));
    }

    public void DeleteDrawing(string drawingKey)
    {
        if (!DrawingKeyShape().IsMatch(drawingKey)) return;
        Removed(drawingKey);
        touched.TryRemove(drawingKey, out _);
        TryDelete(DrawingDir(drawingKey));
    }

    /// <summary>
    /// The drawing was opened: its tiles are kept another <see cref="MercatorTileOptions.UnopenedDays"/>. Nothing happens for a
    /// drawing with no tiles, and the disk is touched at most once a minute per drawing.
    /// </summary>
    public void Touch(string drawingKey) => MarkOpened(drawingKey, force: false);

    private void MarkOpened(string drawingKey, bool force)
    {
        if (!DrawingKeyShape().IsMatch(drawingKey)) return;
        var now = DateTime.UtcNow;
        if (!force && touched.TryGetValue(drawingKey, out var last) && now - last < TimeSpan.FromMinutes(1)) return;
        var dir = DrawingDir(drawingKey);
        if (!Directory.Exists(dir)) return;
        touched[drawingKey] = now;
        try
        {
            File.WriteAllBytes(Path.Combine(dir, ".opened"), []);
        }
        catch (IOException)
        {
        }
    }

    /// <summary>The pages that were queued or running when the process stopped.</summary>
    public IEnumerable<(string DrawingKey, string FileKey, int Page)> Interrupted()
    {
        if (!Directory.Exists(Root)) yield break;
        foreach (var drawing in Directory.EnumerateDirectories(Root))
        {
            var drawingKey = Path.GetFileName(drawing);
            if (!DrawingKeyShape().IsMatch(drawingKey)) continue;
            foreach (var file in Directory.EnumerateDirectories(drawing))
            {
                var fileKey = Path.GetFileName(file);
                if (!FileKeyShape().IsMatch(fileKey)) continue;
                foreach (var pageDir in Directory.EnumerateDirectories(file))
                {
                    if (!int.TryParse(Path.GetFileName(pageDir), NumberStyles.None, CultureInfo.InvariantCulture, out var page)) continue;
                    var manifest = ReadManifest(drawingKey, fileKey, page);
                    if (manifest?.State is TileStates.Queued or TileStates.Running) yield return (drawingKey, fileKey, page);
                }
            }
        }
    }

    /// <summary>Deletes the folders of drawings not opened for the option's days, and scratch files a crash left. Returns the folders deleted.</summary>
    public int Sweep(DateTime nowUtc, bool workIdle)
    {
        var deleted = 0;
        if (!Directory.Exists(Root)) return 0;
        var cutoff = nowUtc - TimeSpan.FromDays(options.Value.UnopenedDays);
        foreach (var drawing in Directory.EnumerateDirectories(Root))
        {
            var name = Path.GetFileName(drawing);
            if (!DrawingKeyShape().IsMatch(name)) continue;
            var marker = Path.Combine(drawing, ".opened");
            var last = File.Exists(marker) ? File.GetLastWriteTimeUtc(marker) : Directory.GetCreationTimeUtc(drawing);
            if (last >= cutoff) continue;
            Removed(name);
            TryDelete(drawing);
            touched.TryRemove(name, out _);
            deleted++;
        }
        if (workIdle && Directory.Exists(WorkRoot))
        {
            foreach (var leftover in Directory.EnumerateFiles(WorkRoot))
            {
                try
                {
                    File.Delete(leftover);
                }
                catch (IOException)
                {
                }
            }
        }
        return deleted;
    }

    private static void TryDelete(string directory)
    {
        try
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
        catch (IOException)
        {
            // A reader holds a tile open (Windows); the sweep takes it on its next pass.
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}

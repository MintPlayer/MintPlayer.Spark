using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;

namespace Mercator.Pcb.Packs;

/// <summary>The upstream archives: downloaded once into the cache, checked against their pins every time, read as zips.</summary>
internal static class Archives
{
    public static HttpClient CreateClient()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Mercator-pack-builder");
        return http;
    }

    /// <summary>
    /// The pin's archive in the cache, downloaded when missing. Its content hash must be the pin's, or the reason is returned: the
    /// caller collects every pin's before it stops, so one run names every hash to check.
    /// </summary>
    public static async Task<(string Path, string? Mismatch)> EnsureAsync(Pin pin, string cache, bool offline, HttpClient http, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(cache);
        var path = Path.Combine(cache, pin.FileName);
        if (File.Exists(path))
            return (path, Keep(pin, path, cache));
        if (offline)
            throw new PackBuildException($"{pin.Source} {pin.Id}: {pin.FileName} is not in {cache}, and --offline allows no download.");

        Console.WriteLine($"Downloading {pin.Source} {pin.Id} {pin.Version}");
        var partial = path + ".part";
        try
        {
            await using (var body = await http.GetStreamAsync(pin.Url, cancellationToken))
            await using (var file = File.Create(partial))
                await body.CopyToAsync(file, cancellationToken);
            return (path, Keep(pin, partial, cache));
        }
        catch (HttpRequestException exception)
        {
            throw new PackBuildException($"{pin.Source} {pin.Id}: the download from {pin.Url} failed: {exception.Message}");
        }
        finally
        {
            File.Delete(partial);
        }
    }

    /// <summary>
    /// Files the archive in the cache under its content hash, and says why when that is not the pin's: a mismatched archive is
    /// kept under its own hash, where only a pin that names that hash finds it, so checking it and pinning it costs no second
    /// download.
    /// </summary>
    private static string? Keep(Pin pin, string file, string cache)
    {
        var actual = ContentHash(file);
        var home = Path.Combine(cache, $"{actual}.zip");
        if (!string.Equals(Path.GetFullPath(file), Path.GetFullPath(home), StringComparison.OrdinalIgnoreCase))
            File.Move(file, home, overwrite: true);
        return actual == pin.Sha256
            ? null
            : $"{pin.Source} {pin.Id} {pin.Version}: the archive's content hash is {actual}, and pins.txt says {pin.Sha256}.";
    }

    /// <summary>
    /// The SHA-256 of an archive's content, not of its bytes: GitHub and GitLab make a commit's zip on request and may zip it
    /// again differently (one of LibrePCB's own published hashes no longer matched GitHub's zip on 2026-12-16), while the
    /// commit's files cannot change. It is the SHA-256 of the lines <c>sha256sum</c> would print for every file, below the
    /// archive's top folder, sorted by path: "&lt;sha256&gt;  &lt;path&gt;\n".
    /// </summary>
    public static string ContentHash(string archive)
    {
        using var zip = ZipFile.OpenRead(archive);
        var lines = new List<(string Path, string Line)>();
        foreach (var entry in zip.Entries)
        {
            var path = RelativePath(entry);
            if (path.Length == 0 || entry.FullName.EndsWith('/'))
                continue;
            using var content = entry.Open();
            lines.Add((path, $"{Convert.ToHexStringLower(SHA256.HashData(content))}  {path}\n"));
        }

        var manifest = string.Concat(lines.OrderBy(line => line.Path, StringComparer.Ordinal).Select(line => line.Line));
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(manifest)));
    }

    /// <summary>An entry's path below the archive's one top folder (a GitLab or GitHub archive has one), or "" for the folder itself.</summary>
    public static string RelativePath(ZipArchiveEntry entry)
    {
        var slash = entry.FullName.IndexOf('/');
        return slash < 0 ? "" : entry.FullName[(slash + 1)..];
    }

    public static string ReadText(ZipArchiveEntry entry)
    {
        using var reader = new StreamReader(entry.Open(), Encoding.UTF8);
        return reader.ReadToEnd();
    }
}

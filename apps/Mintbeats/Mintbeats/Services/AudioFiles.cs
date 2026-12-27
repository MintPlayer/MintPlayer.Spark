using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;

namespace Mintbeats.Services;

/// <summary>A file that came in and is not kept yet. Disposing it throws it away, unless it was kept.</summary>
public sealed class IncomingAudio(string path, string hash, long bytes) : IDisposable
{
    public string Path => path;
    public string Hash => hash;
    public long Bytes => bytes;

    public void Dispose() => File.Delete(path);
}

/// <summary>
/// The recordings on disk (docs/mintbeats_PRD.md D55, D57): <c>{root}/{first two characters}/{sha-256}.opus</c>, in the folder
/// <c>Mintbeats:Audio:Root</c>. Without that setting there is no own audio.
/// </summary>
[Register(ServiceLifetime.Singleton)]
public sealed partial class AudioFiles
{
    private const string Extension = ".opus";

    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly IOptions<MintbeatsQuotas> quotas;
    [Inject] private readonly ILogger<AudioFiles> logger;

    private readonly Lock gate = new();
    /// <summary>What all files take; counted once, and again by each sweep.</summary>
    private long? total;

    private string? Root => configuration["Mintbeats:Audio:Root"] is { } root && !string.IsNullOrWhiteSpace(root) ? Path.GetFullPath(root) : null;

    public bool IsOn => Root is not null;

    /// <summary>Whether it is a SHA-256 as the browser writes it. Anything else never becomes a path.</summary>
    public static bool IsHash(string? hash) => hash is not null && HashPattern().IsMatch(hash);

    private string PathOf(string hash)
        => IsHash(hash) ? Path.Combine(Root!, hash[..2], hash + Extension) : throw new ArgumentException("Not a hash.", nameof(hash));

    /// <summary>The file's path, or null when it is not there.</summary>
    public string? Find(string hash) => IsOn && PathOf(hash) is var path && File.Exists(path) ? path : null;

    /// <summary>Writes what comes in to a file of its own, no more than <paramref name="maxBytes"/>. Null when there is more.</summary>
    public async Task<IncomingAudio?> ReceiveAsync(Stream body, long maxBytes, CancellationToken ct)
    {
        var folder = Path.Combine(Root!, "incoming");
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, Guid.NewGuid().ToString("N"));
        var isDone = false;
        try
        {
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[64 * 1024];
            var bytes = 0L;
            await using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                int read;
                while ((read = await body.ReadAsync(buffer, ct)) > 0)
                {
                    if ((bytes += read) > maxBytes)
                        return null;
                    hash.AppendData(buffer, 0, read);
                    await file.WriteAsync(buffer.AsMemory(0, read), ct);
                }
            }
            isDone = true;
            return new(path, Convert.ToHexStringLower(hash.GetHashAndReset()), bytes);
        }
        finally
        {
            if (!isDone)
                File.Delete(path);
        }
    }

    /// <summary>Keeps a file under its hash; false when all files together would take too much (D55).</summary>
    public bool Keep(IncomingAudio incoming)
    {
        lock (gate)
        {
            var path = PathOf(incoming.Hash);
            if (File.Exists(path))
            {
                // It may have been about to go: from now on it is new again (AudioSweep).
                File.SetLastWriteTimeUtc(path, DateTime.UtcNow);
                return true;
            }

            var limit = quotas.Value.MaxAudioTotalBytes;
            var after = (total ??= Count()) + incoming.Bytes;
            if (after > limit)
            {
                logger.LogError("A recording was refused: all recordings together would take {Bytes} of {Limit} bytes.", after, limit);
                return false;
            }
            if (after > limit / 10 * 8)
                logger.LogWarning("The recordings take {Bytes} of {Limit} bytes.", after, limit);

            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.Move(incoming.Path, path);
            total = after;
            return true;
        }
    }

    /// <summary>The hashes of the files that were last added before <paramref name="before"/>. Uploads that broke off are removed on the way.</summary>
    public IReadOnlyList<string> Before(DateTime before)
    {
        if (Root is not { } root || !Directory.Exists(root))
            return [];
        var hashes = new List<string>();
        foreach (var path in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories))
        {
            if (File.GetLastWriteTimeUtc(path) >= before)
                continue;
            var name = Path.GetFileNameWithoutExtension(path);
            if (Path.GetExtension(path) == Extension && IsHash(name)) hashes.Add(name);
            else if (Path.GetFileName(Path.GetDirectoryName(path)) == "incoming") File.Delete(path);
        }
        return hashes;
    }

    /// <summary>Removes a file that is still older than <paramref name="before"/>.</summary>
    public bool Remove(string hash, DateTime before)
    {
        lock (gate)
        {
            var file = new FileInfo(PathOf(hash));
            if (!file.Exists || file.LastWriteTimeUtc >= before)
                return false;
            file.Delete();
            total = null;
            return true;
        }
    }

    private long Count()
        => Root is { } root && Directory.Exists(root)
            ? new DirectoryInfo(root).EnumerateFiles("*" + Extension, SearchOption.AllDirectories).Sum(f => f.Length)
            : 0;

    [GeneratedRegex("^[0-9a-f]{64}$")]
    private static partial Regex HashPattern();
}

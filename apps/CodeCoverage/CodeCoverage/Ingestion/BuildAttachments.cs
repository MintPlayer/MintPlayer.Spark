using System.IO.Compression;
using System.Text;
using CodeCoverage.Entities;
using MintPlayer.Spark.Files.Storage;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Reads an upload's objects on its build in Files' store (#756 M8d, PRD D13). <see cref="UploadAttachments"/> names
/// them.
/// </summary>
public static class BuildAttachments
{
    /// <summary>The object <paramref name="name"/> of <paramref name="build"/> as text, un-gzipped when the action gzipped it (its default); null when there is none.</summary>
    public static async Task<string?> ReadTextAsync(IFileStore files, Build build, string name, CancellationToken cancellationToken)
    {
        if (await ReadStoredAsync(files, build, name, cancellationToken) is not { } bytes)
            return null;

        if (bytes.Length >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b)
        {
            await using var gzip = new GZipStream(new MemoryStream(bytes), CompressionMode.Decompress);
            using var reader = new StreamReader(gzip, Encoding.UTF8);
            return await reader.ReadToEndAsync(cancellationToken);
        }

        return Encoding.UTF8.GetString(bytes);
    }

    /// <summary>The object <paramref name="name"/> of <paramref name="build"/> as stored (gzipped or not); null when there is none.</summary>
    public static async Task<byte[]?> ReadStoredAsync(IFileStore files, Build build, string name, CancellationToken cancellationToken)
    {
        await using var stream = await files.OpenReadAsync(files.EntityKey(build.Id.Value, name), cancellationToken);
        if (stream is null) return null;

        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer, cancellationToken);
        return buffer.ToArray();
    }
}

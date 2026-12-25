using System.Globalization;
using Microsoft.Net.Http.Headers;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// A stored file as a download (annotation PRD D17, D25, D26), with byte ranges so a viewer can read the part of a large scan or PDF
/// it needs. The headers keep it from ever running as a page on the site: the type is the sniffed one, <c>nosniff</c> is set, the
/// content security policy is <c>sandbox; default-src 'none'</c> as Spark's files library sets it (<see cref="SparkFileServing"/>),
/// and anything a browser cannot show as a picture is an attachment. The ETag is the file's SHA-256; the cache is private and
/// revalidated, so a right that was taken away is not outlived by a cached copy.
/// </summary>
public sealed class StoredFileResult(IFileStore files, string key, string name, string contentType, long length, string sha256, bool immutable = false) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        var request = httpContext.Request;
        var response = httpContext.Response;
        var etag = new EntityTagHeaderValue($"\"{sha256}\"");

        response.Headers.ETag = etag.ToString();
        // A point cloud's slab never changes (field notes PRD D55): the owner's browser keeps it without asking again.
        response.Headers.CacheControl = immutable ? "private, max-age=31536000, immutable" : "private, no-cache";
        response.Headers.AcceptRanges = "bytes";
        response.Headers["Content-Security-Policy"] = SparkFileServing.ContentSecurityPolicy;
        response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";
        response.Headers.XContentTypeOptions = "nosniff";
        response.Headers.ContentDisposition = SparkFileServing.ContentDisposition(name, MercatorFileSniffer.IsInlineType(contentType));
        response.ContentType = contentType;

        if (request.Headers.IfNoneMatch.Count > 0
            && EntityTagHeaderValue.TryParse(request.Headers.IfNoneMatch[0], out var match)
            && match.Compare(etag, useStrongComparison: false))
        {
            response.StatusCode = StatusCodes.Status304NotModified;
            return;
        }

        var (start, end, satisfiable) = ParseRange(request.Headers.Range.ToString(), request.Headers.IfRange.ToString(), etag, length);
        if (!satisfiable)
        {
            response.StatusCode = StatusCodes.Status416RangeNotSatisfiable;
            response.Headers.ContentRange = $"bytes */{length.ToString(CultureInfo.InvariantCulture)}";
            return;
        }

        var partial = start != 0 || end != length - 1;
        response.StatusCode = partial ? StatusCodes.Status206PartialContent : StatusCodes.Status200OK;
        if (partial) response.Headers.ContentRange = $"bytes {start}-{end}/{length}";
        response.ContentLength = length == 0 ? 0 : end - start + 1;
        if (HttpMethods.IsHead(request.Method) || length == 0) return;

        await using var stream = await files.OpenReadAsync(key, httpContext.RequestAborted);
        if (stream is null)
        {
            // Nothing was sent yet, but the headers are set for a body: the file's bytes are gone from the store.
            response.Headers.Remove(HeaderNames.ContentRange);
            response.ContentLength = null;
            response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        await Skip(stream, start, httpContext.RequestAborted);
        var remaining = end - start + 1;
        var buffer = new byte[81920];
        while (remaining > 0)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining)), httpContext.RequestAborted);
            if (read == 0) break;
            await response.Body.WriteAsync(buffer.AsMemory(0, read), httpContext.RequestAborted);
            remaining -= read;
        }
    }

    private static async Task Skip(Stream stream, long count, CancellationToken ct)
    {
        if (count == 0) return;
        if (stream.CanSeek)
        {
            stream.Seek(count, SeekOrigin.Begin);
            return;
        }
        var buffer = new byte[81920];
        while (count > 0)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, count)), ct);
            if (read == 0) return;
            count -= read;
        }
    }

    /// <summary>
    /// One range of <c>bytes=</c>: <c>a-b</c>, <c>a-</c> or <c>-n</c>. No header, a header for another unit, several ranges, or an
    /// <c>If-Range</c> that is not this file's ETag give the whole file (RFC 9110); a start past the end is unsatisfiable.
    /// </summary>
    internal static (long Start, long End, bool Satisfiable) ParseRange(string range, string ifRange, EntityTagHeaderValue etag, long length)
    {
        var whole = (0L, length - 1, true);
        if (string.IsNullOrEmpty(range) || !range.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase) || range.Contains(',')) return whole;
        if (!string.IsNullOrEmpty(ifRange) && ifRange != etag.ToString()) return whole;
        var spec = range["bytes=".Length..].Trim();
        var dash = spec.IndexOf('-');
        if (dash < 0) return whole;
        var first = spec[..dash].Trim();
        var last = spec[(dash + 1)..].Trim();
        if (first.Length == 0)
        {
            // The last n bytes.
            if (!long.TryParse(last, NumberStyles.None, CultureInfo.InvariantCulture, out var n) || n == 0) return length == 0 ? whole : (0, 0, false);
            return length == 0 ? whole : (Math.Max(0, length - n), length - 1, true);
        }
        if (!long.TryParse(first, NumberStyles.None, CultureInfo.InvariantCulture, out var start)) return whole;
        if (start >= length) return length == 0 ? whole : (0, 0, false);
        var end = length - 1;
        if (last.Length > 0)
        {
            if (!long.TryParse(last, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) || parsed < start) return whole;
            end = Math.Min(parsed, length - 1);
        }
        return (start, end, true);
    }
}

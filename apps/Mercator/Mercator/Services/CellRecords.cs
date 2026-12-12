using System.Buffers;
using System.IO.Compression;
using System.Text;
using System.Text.Json;

namespace Mercator.Services;

/// <summary>
/// A cell's records (docs/mercator_PRD.md D33, §5.14): one <c>[handle, record]</c> per line, each line ending in a line
/// feed, gzip'd. The server reads each line's handle as the bytes stream, and copies the rest of the line or drops it
/// without holding it, so a cell costs memory for its gzip only. The server never parses a record (D32).
/// </summary>
internal static class CellRecords
{
    /// <summary>A cell whose bytes are not records as the editor writes them.</summary>
    public sealed class InvalidCellException(string message) : Exception(message);

    /// <summary>
    /// What a read found: every line and its bytes, and of those the lines copied to the output. Lines and bytes
    /// count what was read, decompressed.
    /// </summary>
    public readonly record struct Scan(long Records, long Bytes, long KeptRecords, long KeptBytes);

    // `["` + at most 16 hex digits + `",`
    private const int MaxPrefix = 20;

    /// <summary>True when <paramref name="data"/> starts as a gzip member does (RFC 1952: 1F 8B, then deflate).</summary>
    public static bool IsGzip(ReadOnlySpan<byte> data) => data.Length >= 3 && data[0] == 0x1F && data[1] == 0x8B && data[2] == 0x08;

    /// <summary>
    /// Reads the gzip'd records in <paramref name="gzip"/>: each line must start with its handle, no handle twice, and the
    /// records may not pass <paramref name="maxBytes"/> decompressed. When <paramref name="output"/> is given, each line
    /// whose handle <paramref name="keep"/> accepts is copied to it.
    /// </summary>
    public static async Task<Scan> ReadAsync(Stream gzip, long maxBytes, Func<string, bool>? keep, Stream? output, CancellationToken ct)
    {
        var buffer = ArrayPool<byte>.Shared.Rent(64 * 1024);
        var prefix = new byte[MaxPrefix];
        var prefixLength = 0;
        var inLine = false;
        var copying = false;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        long records = 0, bytes = 0, kept = 0, keptBytes = 0, lineBytes = 0;
        try
        {
            await using var inflate = new GZipStream(gzip, CompressionMode.Decompress, leaveOpen: true);
            int read;
            while ((read = await ReadSomeAsync(inflate, buffer, ct)) > 0)
            {
                bytes += read;
                if (bytes > maxBytes) throw new InvalidCellException($"A cell holds at most {maxBytes / (1024 * 1024)} MB of records.");
                var at = 0;
                while (at < read)
                {
                    if (!inLine)
                    {
                        // The line's start, up to and with the comma after its handle.
                        var b = buffer[at++];
                        if (prefixLength == MaxPrefix || b == (byte)'\n') throw new InvalidCellException("Each line of a cell is [handle, record].");
                        prefix[prefixLength++] = b;
                        if (b != (byte)',') continue;
                        var handle = HandleOf(prefix.AsSpan(0, prefixLength));
                        if (!seen.Add(handle)) throw new InvalidCellException($"Two records of a cell have handle {handle}.");
                        inLine = true;
                        lineBytes = prefixLength;
                        copying = output is not null && (keep?.Invoke(handle) ?? true);
                        if (copying) await output!.WriteAsync(prefix.AsMemory(0, prefixLength), ct);
                        prefixLength = 0;
                        continue;
                    }
                    var end = Array.IndexOf(buffer, (byte)'\n', at, read - at);
                    var stop = end < 0 ? read : end + 1;
                    if (copying) await output!.WriteAsync(buffer.AsMemory(at, stop - at), ct);
                    lineBytes += stop - at;
                    at = stop;
                    if (end < 0) continue;
                    records++;
                    if (copying)
                    {
                        kept++;
                        keptBytes += lineBytes;
                    }
                    inLine = false;
                }
            }
        }
        catch (InvalidDataException)
        {
            throw new InvalidCellException("A cell is not gzip'd records.");
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
        if (inLine || prefixLength > 0) throw new InvalidCellException("A cell's last line ends without a line feed.");
        return new Scan(records, bytes, kept, keptBytes);
    }

    /// <summary>
    /// A save's changes to a cell (D33, saves by cell): the lines of <paramref name="gzip"/> (none for a new cell) whose
    /// handle is not among <paramref name="changes"/>, then each upserted record; a null change deletes. Returns the cell
    /// gzip'd again, and what it holds.
    /// </summary>
    public static async Task<(MemoryStream Gzip, long Records, long Bytes)> MergeAsync(Stream? gzip, IReadOnlyDictionary<string, JsonElement?> changes, long maxBytes, CancellationToken ct)
    {
        var result = new MemoryStream();
        long records = 0, bytes = 0;
        await using (var deflate = new GZipStream(result, CompressionLevel.Fastest, leaveOpen: true))
        {
            if (gzip is not null)
            {
                var scan = await ReadAsync(gzip, maxBytes, handle => !changes.ContainsKey(handle), deflate, ct);
                records = scan.KeptRecords;
                bytes = scan.KeptBytes;
            }
            var line = new ArrayBufferWriter<byte>();
            await using var writer = new Utf8JsonWriter(line, new JsonWriterOptions { SkipValidation = true });
            foreach (var (handle, change) in changes)
            {
                if (change is not { } value) continue;
                line.ResetWrittenCount();
                writer.Reset(line);
                writer.WriteStartArray();
                writer.WriteStringValue(handle);
                value.WriteTo(writer);
                writer.WriteEndArray();
                await writer.FlushAsync(ct);
                await deflate.WriteAsync(line.WrittenMemory, ct);
                deflate.WriteByte((byte)'\n');
                records++;
                bytes += line.WrittenCount + 1;
            }
        }
        if (bytes > maxBytes) throw new InvalidCellException($"A cell holds at most {maxBytes / (1024 * 1024)} MB of records.");
        result.Position = 0;
        return (result, records, bytes);
    }

    // `["1F",` → 1F, its handle checked as the editor writes handles (D32).
    private static string HandleOf(ReadOnlySpan<byte> prefix)
    {
        if (prefix.Length < 5 || prefix[0] != (byte)'[' || prefix[1] != (byte)'"' || prefix[^2] != (byte)'"')
            throw new InvalidCellException("Each line of a cell is [handle, record].");
        var handle = Encoding.ASCII.GetString(prefix[2..^2]);
        if (!DrawingService.Handle().IsMatch(handle)) throw new InvalidCellException("A record's handle is upper-case hex.");
        return handle;
    }

    private static async Task<int> ReadSomeAsync(Stream stream, byte[] buffer, CancellationToken ct)
        => await stream.ReadAsync(buffer.AsMemory(), ct);
}

using System.Text.Json;
using Mercator.Entities;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.Storage;

namespace Mercator.Services;

/// <summary>
/// A drawing with its head and its index (D32, D33, §5.14): the head's members and its chunks, then a line per cell and
/// one per raster (§5.16). The
/// head and each chunk are stored as JSON text and written as raw JSON values, so the server never parses a record, and
/// both streams hold one document at a time. The cells' records are fetched cell by cell (<see cref="CellRecordsResult"/>).
/// </summary>
internal sealed class DrawingContentResult(ISparkStore store, string key, Drawing drawing, DrawingContent content, object usage) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        httpContext.Response.ContentType = "application/json; charset=utf-8";
        httpContext.Response.Headers.CacheControl = "no-store";
        await using var writer = new Utf8JsonWriter(httpContext.Response.Body);

        writer.WriteStartObject();
        writer.WriteString("key", key);
        writer.WriteString("name", drawing.Name);
        writer.WriteString("crs", drawing.Crs);
        writer.WriteString("verticalDatum", drawing.VerticalDatum);
        writer.WriteString("linework", drawing.Linework.ToString());
        writer.WriteString("kind", drawing.Kind.ToString());
        // The starter (styles PRD D46) is read by everyone and edited by nobody. It has no stored records: the browser reads
        // its DXF source instead, which a copy imports into the user's own style drawing.
        var starter = MercatorStarter.IsStarter(key);
        writer.WriteBoolean("readOnly", starter);
        if (starter)
        {
            writer.WriteString("source", MercatorStarter.SourcePath);
            writer.WriteString("sourceVersion", MercatorStarter.Version);
        }
        writer.WriteNumber("version", content.Version);
        writer.WriteString("generation", content.Generation);
        writer.WriteNumber("entityCount", drawing.EntityCount);
        // The links the drawing holds (docs/mercator_pcb_PRD.md D22, §5.8 J2), as the editor states them with a save: the source by
        // its key.
        writer.WriteStartArray("links");
        foreach (var link in drawing.Links)
        {
            writer.WriteStartObject();
            writer.WriteString("sourceId", link.SourceId is { } source ? source[(source.LastIndexOf('/') + 1)..] : null);
            writer.WriteString("kind", link.Kind);
            writer.WriteString("sourceModified", link.SourceModified);
            writer.WriteBoolean("frozen", link.Frozen);
            writer.WriteNumber("conflicts", link.Conflicts);
            if (link.Board is { } board) writer.WriteNumber("board", board);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
        // What the project page knows of a PCB design (docs/mercator_multi_board_PRD.md D27): an editor that finds it otherwise states it.
        writer.WritePropertyName("design");
        writer.WriteRawValue(JsonSerializer.SerializeToUtf8Bytes(ProjectService.DesignOf(drawing), JsonSerializerOptions.Web), skipInputValidation: true);
        writer.WriteNumber("headRecords", content.HeadRecords);
        writer.WriteNumber("cellCount", content.Cells);
        // As raw bytes: JsonSerializer.Serialize into the writer flushes it synchronously, which Kestrel refuses.
        writer.WritePropertyName("usage");
        writer.WriteRawValue(JsonSerializer.SerializeToUtf8Bytes(usage, usage.GetType(), JsonSerializerOptions.Web), skipInputValidation: true);
        writer.WritePropertyName("head");
        writer.WriteRawValue(content.Head, skipInputValidation: true);

        var records = 0L;
        var cells = 0L;
        var rasters = 0L;
        using (var session = store.OpenSession())
        {
            writer.WriteStartObject("chunks");
            await foreach (var row in session.StreamStartingWithAsync<DrawingChunk>(DrawingService.ChunkPrefix(key, content.Generation), ct))
            {
                var chunk = row.Document;
                // Only chunks of the head's depth: a save that split the head after it was read wrote deeper ones.
                if (chunk.Key.Length != content.ChunkDepth) continue;
                writer.WritePropertyName(chunk.Key);
                writer.WriteRawValue(chunk.Json, skipInputValidation: true);
                records += chunk.Count;
                if (writer.BytesPending > 64 * 1024) await writer.FlushAsync(ct);
            }
            writer.WriteEndObject();

            // The index: one line per cell, as stored; its records stay in the cell's file.
            writer.WriteStartArray("cells");
            await foreach (var row in session.StreamStartingWithAsync<DrawingCell>(DrawingService.CellPrefix(key, content.Generation), ct))
            {
                var cell = row.Document;
                writer.WriteStartObject();
                writer.WriteString("cell", cell.Cell);
                writer.WriteNumber("entities", cell.Entities);
                writer.WriteNumber("primitives", cell.Primitives);
                writer.WriteNumber("records", cell.Records);
                writer.WriteNumber("bytes", cell.Bytes);
                writer.WriteNumber("gzipBytes", cell.GzipBytes);
                writer.WriteNumber("version", cell.Version);
                writer.WritePropertyName("box");
                if (cell.Box is { Length: 4 } box)
                {
                    writer.WriteStartArray();
                    foreach (var value in box) writer.WriteNumberValue(value);
                    writer.WriteEndArray();
                }
                else writer.WriteNullValue();
                writer.WriteEndObject();
                cells++;
                if (writer.BytesPending > 64 * 1024) await writer.FlushAsync(ct);
            }
            writer.WriteEndArray();

            // The rasters' index (§5.16): one line per raster; its images stay in its files.
            writer.WriteStartArray("rasters");
            await foreach (var row in session.StreamStartingWithAsync<DrawingRaster>(DrawingService.RasterPrefix(key, content.Generation), ct))
            {
                var raster = row.Document;
                writer.WriteStartObject();
                writer.WriteString("raster", raster.Raster);
                writer.WriteNumber("count", raster.Count);
                writer.WriteString("type", raster.Type);
                writer.WriteNumber("version", raster.Version);
                writer.WriteEndObject();
                rasters++;
                if (writer.BytesPending > 64 * 1024) await writer.FlushAsync(ct);
            }
            writer.WriteEndArray();
        }

        // A save or a commit between reading the head and streaming the rest can leave the streams with other records
        // than the head's version: newer ones are safe (the editor's next save answers 409), missing ones are not. The
        // body is already on its way, so the editor learns it from this flag, written last, and loads again.
        writer.WriteBoolean("complete", records == content.HeadRecords && cells == content.Cells && rasters == content.Rasters);
        writer.WriteEndObject();
        await writer.FlushAsync(ct);
    }
}

/// <summary>Saves of a drawing (docs/spark_live_channels_PRD.md §6.4), each written as it was kept: <c>{ saves: [{ version, origin, ops, cells, entityCount }] }</c>.</summary>
internal sealed class DrawingSavesResult(IReadOnlyList<byte[]> saves) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        var response = httpContext.Response;
        response.ContentType = "application/json; charset=utf-8";
        response.Headers.CacheControl = "no-store";
        await response.Body.WriteAsync("{\"saves\":["u8.ToArray(), httpContext.RequestAborted);
        for (var n = 0; n < saves.Count; n++)
        {
            if (n > 0) await response.Body.WriteAsync(","u8.ToArray(), httpContext.RequestAborted);
            await response.Body.WriteAsync(saves[n], httpContext.RequestAborted);
        }
        await response.Body.WriteAsync("]}"u8.ToArray(), httpContext.RequestAborted);
    }
}

/// <summary>
/// A cell's records, as stored (D33): gzip'd lines, sent with <c>Content-Encoding: gzip</c> so the browser inflates them,
/// and an ETag of the cell's generation and version. Response compression leaves an encoded body alone. Asked for as
/// <c>application/gzip</c>, the gzip'd bytes are the body itself: the viewer's cache keeps them as stored and inflates
/// them when it reads them (§5.17). Each of the two has its own ETag: with one for both, a 304 tells the browser to use
/// the form it has, also when the other one was asked for.
/// </summary>
internal sealed class CellRecordsResult(IFileStore files, string cellId, string version) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        var asStored = httpContext.Request.Headers.Accept.ToString().Contains("application/gzip", StringComparison.OrdinalIgnoreCase);
        var etag = asStored ? $"\"{version}.gzip\"" : $"\"{version}\"";
        httpContext.Response.Headers.Vary = "Accept";
        if (httpContext.Request.Headers.IfNoneMatch == etag)
        {
            httpContext.Response.StatusCode = StatusCodes.Status304NotModified;
            httpContext.Response.Headers.ETag = etag;
            return;
        }
        await using var records = await files.OpenReadAsync(files.EntityKey(cellId, DrawingCell.RecordsAttachment), ct);
        if (records is null)
        {
            httpContext.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        if (asStored) httpContext.Response.ContentType = "application/gzip";
        else
        {
            httpContext.Response.ContentType = "application/x-ndjson";
            httpContext.Response.Headers.ContentEncoding = "gzip";
        }
        httpContext.Response.Headers.ETag = etag;
        // Private: a drawing is its owner's; the ETag lets the browser revalidate.
        httpContext.Response.Headers.CacheControl = "private, no-cache";
        httpContext.Response.ContentLength = StoredLength.Of(records);
        await records.CopyToAsync(httpContext.Response.Body, ct);
    }
}

/// <summary>
/// One of a raster's images, as stored (§5.16): already compressed (WebP or PNG), so sent as it is, with an ETag of the
/// raster's generation and version.
/// </summary>
internal sealed class RasterImageResult(IFileStore files, string rasterId, string image, string type, string etag) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        if (httpContext.Request.Headers.IfNoneMatch == etag)
        {
            httpContext.Response.StatusCode = StatusCodes.Status304NotModified;
            httpContext.Response.Headers.ETag = etag;
            return;
        }
        await using var bytes = await files.OpenReadAsync(files.EntityKey(rasterId, image), ct);
        if (bytes is null)
        {
            httpContext.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        httpContext.Response.ContentType = type;
        httpContext.Response.Headers.ETag = etag;
        // Private: a drawing is its owner's; the ETag lets the browser revalidate.
        httpContext.Response.Headers.CacheControl = "private, no-cache";
        httpContext.Response.ContentLength = StoredLength.Of(bytes);
        await bytes.CopyToAsync(httpContext.Response.Body, ct);
    }
}

/// <summary>A stored object's size for a response's Content-Length, when its stream knows it; otherwise the body is chunked.</summary>
internal static class StoredLength
{
    public static long? Of(Stream stream)
    {
        try
        {
            return stream.Length;
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }
}

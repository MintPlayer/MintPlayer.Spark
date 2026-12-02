using System.Text.Json;
using Mercator.Entities;
using Raven.Client.Documents;
using Raven.Client.Documents.Attachments;
using Raven.Client.Documents.Operations.Attachments;

namespace Mercator.Services;

/// <summary>
/// A drawing with its head and its index (D32, D33, §5.14): the head's members and its chunks, then a line per cell and
/// one per raster (§5.16). The
/// head and each chunk are stored as JSON text and written as raw JSON values, so the server never parses a record, and
/// both streams hold one document at a time. The cells' records are fetched cell by cell (<see cref="CellRecordsResult"/>).
/// </summary>
internal sealed class DrawingContentResult(IDocumentStore store, string key, Drawing drawing, DrawingContent content, object usage) : IResult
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
        writer.WriteNumber("version", content.Version);
        writer.WriteString("generation", content.Generation);
        writer.WriteNumber("entityCount", drawing.EntityCount);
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
        using (var session = store.OpenAsyncSession())
        {
            writer.WriteStartObject("chunks");
            await using (var stream = await session.Advanced.StreamAsync<DrawingChunk>(DrawingService.ChunkPrefix(key, content.Generation), token: ct))
            {
                while (await stream.MoveNextAsync())
                {
                    var chunk = stream.Current.Document;
                    // Only chunks of the head's depth: a save that split the head after it was read wrote deeper ones.
                    if (chunk.Key.Length != content.ChunkDepth) continue;
                    writer.WritePropertyName(chunk.Key);
                    writer.WriteRawValue(chunk.Json, skipInputValidation: true);
                    records += chunk.Count;
                    if (writer.BytesPending > 64 * 1024) await writer.FlushAsync(ct);
                }
            }
            writer.WriteEndObject();

            // The index: one line per cell, as stored; its records stay in the cell's attachment.
            writer.WriteStartArray("cells");
            await using (var stream = await session.Advanced.StreamAsync<DrawingCell>(DrawingService.CellPrefix(key, content.Generation), token: ct))
            {
                while (await stream.MoveNextAsync())
                {
                    var cell = stream.Current.Document;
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
            }
            writer.WriteEndArray();

            // The rasters' index (§5.16): one line per raster; its images stay in its attachments.
            writer.WriteStartArray("rasters");
            await using (var stream = await session.Advanced.StreamAsync<DrawingRaster>(DrawingService.RasterPrefix(key, content.Generation), token: ct))
            {
                while (await stream.MoveNextAsync())
                {
                    var raster = stream.Current.Document;
                    writer.WriteStartObject();
                    writer.WriteString("raster", raster.Raster);
                    writer.WriteNumber("count", raster.Count);
                    writer.WriteString("type", raster.Type);
                    writer.WriteNumber("version", raster.Version);
                    writer.WriteEndObject();
                    rasters++;
                    if (writer.BytesPending > 64 * 1024) await writer.FlushAsync(ct);
                }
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

/// <summary>
/// A cell's records, as stored (D33): gzip'd lines, sent with <c>Content-Encoding: gzip</c> so the browser inflates them,
/// and an ETag of the cell's generation and version. Response compression leaves an encoded body alone. Asked for as
/// <c>application/gzip</c>, the gzip'd bytes are the body itself: the viewer's cache keeps them as stored and inflates
/// them when it reads them (§5.17).
/// </summary>
internal sealed class CellRecordsResult(IDocumentStore store, string cellId, string etag) : IResult
{
    public async Task ExecuteAsync(HttpContext httpContext)
    {
        var ct = httpContext.RequestAborted;
        httpContext.Response.Headers.Vary = "Accept";
        if (httpContext.Request.Headers.IfNoneMatch == etag)
        {
            httpContext.Response.StatusCode = StatusCodes.Status304NotModified;
            httpContext.Response.Headers.ETag = etag;
            return;
        }
        using var attachment = await store.Operations.SendAsync(new GetAttachmentOperation(cellId, DrawingCell.RecordsAttachment, AttachmentType.Document, null), token: ct);
        if (attachment is null)
        {
            httpContext.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        var asStored = httpContext.Request.Headers.Accept.ToString().Contains("application/gzip", StringComparison.OrdinalIgnoreCase);
        if (asStored) httpContext.Response.ContentType = "application/gzip";
        else
        {
            httpContext.Response.ContentType = "application/x-ndjson";
            httpContext.Response.Headers.ContentEncoding = "gzip";
        }
        httpContext.Response.Headers.ETag = etag;
        // Private: a drawing is its owner's; the ETag lets the browser revalidate.
        httpContext.Response.Headers.CacheControl = "private, no-cache";
        httpContext.Response.ContentLength = attachment.Details.Size;
        await attachment.Stream.CopyToAsync(httpContext.Response.Body, ct);
    }
}

/// <summary>
/// One of a raster's images, as stored (§5.16): already compressed (WebP or PNG), so sent as it is, with an ETag of the
/// raster's generation and version.
/// </summary>
internal sealed class RasterImageResult(IDocumentStore store, string rasterId, string image, string type, string etag) : IResult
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
        using var attachment = await store.Operations.SendAsync(new GetAttachmentOperation(rasterId, image, AttachmentType.Document, null), token: ct);
        if (attachment is null)
        {
            httpContext.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
        httpContext.Response.ContentType = type;
        httpContext.Response.Headers.ETag = etag;
        // Private: a drawing is its owner's; the ETag lets the browser revalidate.
        httpContext.Response.Headers.CacheControl = "private, no-cache";
        httpContext.Response.ContentLength = attachment.Details.Size;
        await attachment.Stream.CopyToAsync(httpContext.Response.Body, ct);
    }
}

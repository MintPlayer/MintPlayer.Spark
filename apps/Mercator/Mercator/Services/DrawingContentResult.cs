using System.Text.Json;
using Mercator.Entities;
using Raven.Client.Documents;

namespace Mercator.Services;

/// <summary>
/// A drawing with its whole content (S3, D32). The head and each chunk are stored as JSON text and written into the
/// response as raw JSON values, so the server never parses the records and memory holds one chunk at a time: the chunks stream
/// from RavenDB in one read.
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
        writer.WriteNumber("entityCount", drawing.EntityCount);
        writer.WriteNumber("recordCount", content.RecordCount);
        writer.WritePropertyName("usage");
        JsonSerializer.Serialize(writer, usage, usage.GetType(), JsonSerializerOptions.Web);
        writer.WritePropertyName("head");
        writer.WriteRawValue(content.Head, skipInputValidation: true);

        writer.WriteStartObject("chunks");
        var records = 0L;
        using (var session = store.OpenAsyncSession())
        {
            await using var stream = await session.Advanced.StreamAsync<DrawingChunk>(DrawingService.ChunkPrefix(key), token: ct);
            while (await stream.MoveNextAsync())
            {
                var chunk = stream.Current.Document;
                // Only chunks of the head's depth: a save that split the content after the head was read wrote deeper ones.
                if (chunk.Key.Length != content.ChunkDepth) continue;
                writer.WritePropertyName(chunk.Key);
                writer.WriteRawValue(chunk.Json, skipInputValidation: true);
                records += chunk.Count;
                if (writer.BytesPending > 64 * 1024) await writer.FlushAsync(ct);
            }
        }
        writer.WriteEndObject();

        // A save between reading the head and streaming the chunks can leave the stream with other records than the
        // head's version: newer ones are safe (the editor's next save answers 409), missing ones are not. The body is
        // already on its way, so the editor learns it from this flag, written last, and loads again.
        writer.WriteBoolean("complete", records == content.RecordCount);
        writer.WriteEndObject();
        await writer.FlushAsync(ct);
    }
}

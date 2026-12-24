using System.IO.Compression;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Migrations;
using Raven.Client.Documents;

namespace Mercator.Migrations;

/// <summary>
/// The pack build rounded a pin's angle to six decimals, so a shipped header's pins ended up to 1.3 nm off the grid and wires did not join
/// them (#942). The editor reads such an angle as the quarter turn it means; this corrects the stored records once, so the data is right too.
/// </summary>
/// <remarks>
/// The one place where the server reads a record (D32 keeps it from doing so). It touches the cells of PCB designs and symbols, a
/// snapshot's too, and writes a cell only when a pin in it changed, so it can run again. Only RavenDB ever held such data.
/// </remarks>
public partial class M_202612241200_PcbPinsPointExactly : ISparkMigration
{
    public static long Version => 202612241200;

    public static string? Description => "PCB pins: an angle that was rounded off a quarter turn becomes that quarter turn";

    private const double Nearly = 1e-6;

    // Names and texts stay as the editor wrote them, not as \u escapes.
    private static readonly JsonSerializerOptions AsWritten = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    [Inject] private readonly IDocumentStore? raven;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null) return;

        var drawings = new List<string>();
        using (var session = raven.OpenAsyncSession())
        {
            await using var stream = await session.Advanced.StreamAsync<Drawing>("Drawings/", token: cancellationToken);
            while (await stream.MoveNextAsync())
            {
                if (stream.Current.Document.Kind is EMercatorDrawingKind.PcbDesign or EMercatorDrawingKind.PcbSymbol) drawings.Add(stream.Current.Id);
            }
        }

        foreach (var drawing in drawings) await CorrectAsync(drawing, cancellationToken);
    }

    private async Task CorrectAsync(string drawingId, CancellationToken cancellationToken)
    {
        var key = drawingId["Drawings/".Length..];
        var cells = new List<string>();
        using (var session = raven!.OpenAsyncSession())
        {
            await using var stream = await session.Advanced.StreamAsync<DrawingCell>($"DrawingCells/{key}/", token: cancellationToken);
            while (await stream.MoveNextAsync()) cells.Add(stream.Current.Id);
        }

        foreach (var id in cells)
        {
            // A session per cell: a design has more of them than one session's requests.
            using var session = raven.OpenAsyncSession();
            using var stored = await session.Advanced.Attachments.GetAsync(id, DrawingCell.RecordsAttachment, cancellationToken);
            if (stored is null) continue;
            if (await RewriteAsync(stored.Stream, cancellationToken) is not { } rewritten) continue;

            await using var gzip = rewritten.Gzip;
            var cell = await session.LoadAsync<DrawingCell>(id, cancellationToken);
            var grown = gzip.Length - cell.GzipBytes;
            cell.Bytes = rewritten.Bytes;
            cell.GzipBytes = gzip.Length;

            var live = await session.LoadAsync<DrawingContent>($"DrawingContents/{key}", cancellationToken);
            if (live is not null && live.Generation == cell.Generation)
            {
                // Browsers keep a cell by its generation and version, and a tab that is open must not save over this (409).
                cell.Version = ++live.Version;
                live.Bytes += grown;
                (await session.LoadAsync<Drawing>(drawingId, cancellationToken)).ContentBytes = live.Bytes;
            }
            else if (await session.LoadAsync<DrawingContent>($"DrawingContents/{key}/{cell.Generation}", cancellationToken) is { } frozen)
            {
                // A snapshot's: nothing edits it, so its version stays the one it was taken at.
                frozen.Bytes += grown;
            }

            session.Advanced.Attachments.Store(id, DrawingCell.RecordsAttachment, gzip, "application/gzip");
            await session.SaveChangesAsync(cancellationToken);
        }
    }

    /// <summary>The cell's lines with its pins corrected, or null when none needs it.</summary>
    internal static async Task<(MemoryStream Gzip, long Bytes)?> RewriteAsync(Stream records, CancellationToken cancellationToken)
    {
        var changed = false;
        long bytes = 0;
        var gzip = new MemoryStream();
        await using (var inflate = new GZipStream(records, CompressionMode.Decompress, leaveOpen: true))
        await using (var deflate = new GZipStream(gzip, CompressionLevel.Fastest, leaveOpen: true))
        using (var reader = new StreamReader(inflate, new UTF8Encoding(false)))
        {
            while (await reader.ReadLineAsync(cancellationToken) is { } line)
            {
                var corrected = Correct(line);
                changed |= corrected is not null;
                var written = Encoding.UTF8.GetBytes((corrected ?? line) + "\n");
                await deflate.WriteAsync(written, cancellationToken);
                bytes += written.Length;
            }
        }
        if (!changed)
        {
            await gzip.DisposeAsync();
            return null;
        }
        gzip.Position = 0;
        return (gzip, bytes);
    }

    /// <summary>A <c>[handle, record]</c> line whose record is a pin that points almost along an axis, corrected; null for any other line.</summary>
    private static string? Correct(string line)
    {
        if (!line.Contains("\"PcbPin\"", StringComparison.Ordinal)) return null;
        if (JsonNode.Parse(line) is not JsonArray { Count: 2 } entry || entry[1] is not JsonObject record) return null;
        if ((string?)record["$t"] != "PcbPin" || record["rotation"] is not JsonValue stored || !stored.TryGetValue<double>(out var rotation)) return null;
        var quarter = Math.Round(rotation / (Math.PI / 2)) * (Math.PI / 2);
        if (rotation == quarter || Math.Abs(rotation - quarter) > Nearly) return null;
        record["rotation"] = quarter;
        return entry.ToJsonString(AsWritten);
    }
}

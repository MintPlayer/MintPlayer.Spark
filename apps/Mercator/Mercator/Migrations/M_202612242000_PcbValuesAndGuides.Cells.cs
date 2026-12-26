using System.IO.Compression;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Mercator.Entities;

namespace Mercator.Migrations;

// A drawing's cells as this migration reads and writes them. Here, and not in a class of its own: only a migration may name RavenDB (SPARK069).
// A cell is written only when a line of it changed, so the migration can run again.
public partial class M_202612242000_PcbValuesAndGuides
{
    // Names and texts stay as the editor wrote them, not as \u escapes.
    private static readonly JsonSerializerOptions AsWritten = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>The ids of a drawing's cells, of every generation or of one: a snapshot's are among them.</summary>
    private async Task<List<(string Id, string Generation)>> CellsAsync(string key, CancellationToken cancellationToken)
    {
        var cells = new List<(string, string)>();
        using var session = raven!.OpenAsyncSession();
        await using var stream = await session.Advanced.StreamAsync<DrawingCell>($"DrawingCells/{key}/", token: cancellationToken);
        while (await stream.MoveNextAsync()) cells.Add((stream.Current.Id, stream.Current.Document.Generation));
        return cells;
    }

    /// <summary>Calls <paramref name="read"/> with each line of a cell.</summary>
    private async Task ReadCellAsync(string id, Action<string> read, CancellationToken cancellationToken)
    {
        using var session = raven!.OpenAsyncSession();
        using var stored = await session.Advanced.Attachments.GetAsync(id, DrawingCell.RecordsAttachment, cancellationToken);
        if (stored is null) return;
        await using var inflate = new GZipStream(stored.Stream, CompressionMode.Decompress);
        using var reader = new StreamReader(inflate, new UTF8Encoding(false));
        while (await reader.ReadLineAsync(cancellationToken) is { } line) read(line);
    }

    /// <summary>
    /// Writes a cell's lines as <paramref name="correct"/> gives them, which answers null for a line that is right, and keeps the sizes and versions
    /// of the cell, its content and its drawing.
    /// </summary>
    private async Task CorrectCellAsync(string drawingId, string id, Func<string, string?> correct, CancellationToken cancellationToken)
    {
        var key = drawingId["Drawings/".Length..];
        // A session per cell: a design has more of them than one session's requests.
        using var session = raven!.OpenAsyncSession();
        using var stored = await session.Advanced.Attachments.GetAsync(id, DrawingCell.RecordsAttachment, cancellationToken);
        if (stored is null) return;
        if (await RewriteAsync(stored.Stream, correct, cancellationToken) is not { } rewritten) return;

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

    private static async Task<(MemoryStream Gzip, long Bytes)?> RewriteAsync(Stream records, Func<string, string?> correct, CancellationToken cancellationToken)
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
                var corrected = correct(line);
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
}

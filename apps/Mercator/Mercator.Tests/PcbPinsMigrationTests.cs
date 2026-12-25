using System.IO.Compression;
using System.Text;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Migrations;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A pin whose angle the pack build rounded off a quarter turn gets that quarter turn (#942), in live content and in a snapshot. RavenDB only:
/// no other store ever held such data.
/// </summary>
public sealed class PcbPinsMigrationTests : RavenSparkTestDriver
{
    private const string Rounded = """["1F",{"$t":"PcbPin","number":"2","name":"é~{RESET}","rotation":3.141593,"length":3.81}]""";
    private const string Exact = """["1F",{"$t":"PcbPin","number":"2","name":"é~{RESET}","rotation":3.141592653589793,"length":3.81}]""";

    // A pin that really points askew, one that is right, and another class with the same number: none of them changes.
    private const string Others = """
        ["20",{"$t":"PcbPin","number":"3","rotation":0.785398,"length":2.54}]
        ["21",{"$t":"PcbPin","number":"4","length":2.54}]
        ["22",{"$t":"PcbPad","rotation":3.141593}]
        """;

    private static readonly string Before = Lines(Rounded, Others);
    private static readonly string After = Lines(Exact, Others);

    private static string Lines(params string[] parts) => string.Join('\n', parts).ReplaceLineEndings("\n") + "\n";

    private static MemoryStream Gzip(string text)
    {
        var stream = new MemoryStream();
        using (var deflate = new GZipStream(stream, CompressionLevel.Fastest, leaveOpen: true)) deflate.Write(Encoding.UTF8.GetBytes(text));
        stream.Position = 0;
        return stream;
    }

    private async Task SeedAsync(string key, EMercatorDrawingKind kind, string records)
    {
        using var session = Store.OpenAsyncSession();
        var size = Gzip(records).Length;
        await session.StoreAsync(new Drawing { Name = key, Kind = kind, ContentBytes = 100 + size }, $"Drawings/{key}");
        await session.StoreAsync(new DrawingContent { DrawingId = $"Drawings/{key}", Generation = "g", Version = 7, Bytes = 100 + size }, $"DrawingContents/{key}");
        await session.StoreAsync(new DrawingContent { DrawingId = $"Drawings/{key}", Generation = "snap-1", Version = 5, Bytes = 100 + size }, $"DrawingContents/{key}/snap-1");
        foreach (var generation in new[] { "g", "snap-1" })
        {
            var id = $"DrawingCells/{key}/{generation}/pack:0";
            await session.StoreAsync(new DrawingCell { DrawingId = $"Drawings/{key}", Generation = generation, Cell = "pack:0", Version = 5, Records = 4, Bytes = Encoding.UTF8.GetByteCount(records), GzipBytes = size }, id);
            session.Advanced.Attachments.Store(id, DrawingCell.RecordsAttachment, Gzip(records), "application/gzip");
        }
        await session.SaveChangesAsync();
    }

    private async Task<(DrawingCell Cell, string Records, long Size)> ReadAsync(string key, string generation)
    {
        using var session = Store.OpenAsyncSession();
        var id = $"DrawingCells/{key}/{generation}/pack:0";
        var cell = await session.LoadAsync<DrawingCell>(id);
        using var attachment = await session.Advanced.Attachments.GetAsync(id, DrawingCell.RecordsAttachment);
        using var reader = new StreamReader(new GZipStream(attachment.Stream, CompressionMode.Decompress), Encoding.UTF8);
        return (cell, await reader.ReadToEndAsync(), attachment.Details.Size);
    }

    [Fact]
    public async Task A_rounded_pin_points_exactly_and_a_second_run_changes_nothing()
    {
        await SeedAsync("design", EMercatorDrawingKind.PcbDesign, Before);
        await SeedAsync("symbol", EMercatorDrawingKind.PcbSymbol, Before);
        await SeedAsync("right", EMercatorDrawingKind.PcbDesign, After);

        for (var run = 1; run <= 2; run++)
        {
            await new M_202612241200_PcbPinsPointExactly(raven: Store).UpAsync(CancellationToken.None);

            foreach (var key in new[] { "design", "symbol" })
            {
                var live = await ReadAsync(key, "g");
                live.Records.Should().Be(After);
                live.Cell.Bytes.Should().Be(Encoding.UTF8.GetByteCount(After));
                live.Cell.GzipBytes.Should().Be(live.Size);
                live.Cell.Version.Should().Be(8);

                var frozen = await ReadAsync(key, "snap-1");
                frozen.Records.Should().Be(After);
                frozen.Cell.Version.Should().Be(5);

                using var session = Store.OpenAsyncSession();
                var content = await session.LoadAsync<DrawingContent>($"DrawingContents/{key}");
                content.Version.Should().Be(8);
                content.Bytes.Should().Be(100 + live.Size);
                (await session.LoadAsync<Drawing>($"Drawings/{key}")).ContentBytes.Should().Be(content.Bytes);
                var snapshot = await session.LoadAsync<DrawingContent>($"DrawingContents/{key}/snap-1");
                snapshot.Version.Should().Be(5);
                snapshot.Bytes.Should().Be(100 + frozen.Size);
            }

            (await ReadAsync("right", "g")).Cell.Version.Should().Be(5);
            using var check = Store.OpenAsyncSession();
            (await check.LoadAsync<DrawingContent>("DrawingContents/right")).Version.Should().Be(7);
        }
    }

    [Fact]
    public Task Without_RavenDB_it_does_nothing() => new M_202612241200_PcbPinsPointExactly(raven: null).UpAsync(CancellationToken.None);
}

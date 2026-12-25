using System.IO.Compression;
using System.Text;
using System.Text.Json;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Migrations;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A schematic part that an edit left off the grid goes back on it, with its texts (docs/mercator_pcb_followups_PRD.md D32), on the store
/// SPARK_TEST_DATABASE names. The capacitor is the one the owner could not wire, 2026-12-25.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class SchematicGridMigrationTests : MercatorTest
{
    /// <summary>A capacitor's block: its pins end 3.81 mm above and below its origin.</summary>
    private const string Pins = """
        ["A5",{"$t":"PcbPin","number":"1","location":{"$t":"XYZ","x":0,"y":1.016,"z":0},"rotation":1.5707963267948966,"length":2.794,"owner":{"$h":"9E"}}]
        ["A6",{"$t":"PcbPin","number":"2","location":{"$t":"XYZ","x":0,"y":-1.016,"z":0},"rotation":4.71238898038469,"length":2.794,"owner":{"$h":"9E"}}]
        """;

    private const string Label = """["C0",{"$t":"PcbLabel","owner":{"$h":"1B"},"name":"é","location":{"$t":"XYZ","x":10.16,"y":10.16,"z":0}}]""";

    private static string Capacitor(string handle, string x, string y, string more = "") =>
        $$$"""["{{{handle}}}",{"$t":"Insert","owner":{"$h":"1B"},"pcb":{"$t":"PcbShape","part":{"$t":"PcbPart","id":6,"designator":"C1","gate":"C"}},"attributes":[{"$h":"{{{handle}}}1"}],"block":{"$h":"9E"},"insertPoint":{"$t":"XYZ","x":{{{x}}},"y":{{{y}}},"z":0}{{{more}}}}]""";

    private static string Designator(string handle, string x, string y) =>
        $$$"""["{{{handle}}}1",{"$t":"AttributeEntity","owner":{"$h":"{{{handle}}}"},"alignmentPoint":{"$t":"XYZ","x":{{{x}}},"y":{{{y}}},"z":0},"insertPoint":{"$t":"XYZ","x":{{{x}}},"y":{{{y}}},"z":0},"value":"C1","tagName":"DESIGNATOR"}]""";

    private static string Wire(string x0, string y0, string x1, string y1) =>
        $$$"""["D0",{"$t":"Line","owner":{"$h":"1B"},"pcb":{"$t":"PcbShape","wire":true},"startPoint":{"$t":"XYZ","x":{{{x0}}},"y":{{{y0}}},"z":0},"endPoint":{"$t":"XYZ","x":{{{x1}}},"y":{{{y1}}},"z":0}}]""";

    private static string Lines(params string[] parts) => string.Join('\n', parts).ReplaceLineEndings("\n") + "\n";

    private static MemoryStream Gzip(string text)
    {
        var stream = new MemoryStream();
        using (var deflate = new GZipStream(stream, CompressionLevel.Fastest, leaveOpen: true)) deflate.Write(Encoding.UTF8.GetBytes(text));
        stream.Position = 0;
        return stream;
    }

    private ISparkEntityFiles EntityFiles => Services.GetRequiredService<ISparkEntityFiles>();

    private async Task SeedAsync(string key, string sheet, EMercatorDrawingKind kind = EMercatorDrawingKind.PcbDesign)
    {
        using var session = Store.OpenSession();
        await session.StoreAsync(new Drawing { Name = key, Kind = kind, ContentBytes = 1000 }, $"Drawings/{key}");
        await session.StoreAsync(new DrawingContent { DrawingId = $"Drawings/{key}", Generation = "g", Version = 7, Bytes = 1000 }, $"DrawingContents/{key}");
        foreach (var (name, records) in new[] { ("1B:40:0:0", sheet), ("9E:40:0:0", Lines(Pins)) })
        {
            var id = $"DrawingCells/{key}/g/{name}";
            // Left open: the session reads it when it saves.
            var gzip = Gzip(records);
            await session.StoreAsync(new DrawingCell { DrawingId = $"Drawings/{key}", Generation = "g", Cell = name, Version = 5, Bytes = Encoding.UTF8.GetByteCount(records), GzipBytes = gzip.Length, Box = [0, 0, 277, 190] }, id);
            await EntityFiles.StoreAsync(session, id, DrawingCell.RecordsAttachment, gzip, "application/gzip", CancellationToken.None);
        }
        await session.SaveChangesAsync();
    }

    private async Task<string> ReadAsync(string key)
    {
        await using var stored = await Files.OpenReadAsync(Files.EntityKey($"DrawingCells/{key}/g/1B:40:0:0", DrawingCell.RecordsAttachment), CancellationToken.None);
        using var reader = new StreamReader(new GZipStream(stored!, CompressionMode.Decompress), Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    private static (double X, double Y) At(string records, string handle, string point)
    {
        foreach (var line in records.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            using var entry = JsonDocument.Parse(line);
            if (entry.RootElement[0].GetString() != handle) continue;
            var at = entry.RootElement[1].GetProperty(point);
            return (at.GetProperty("x").GetDouble(), at.GetProperty("y").GetDouble());
        }
        throw new InvalidOperationException($"There is no record {handle}.");
    }

    private static void ShouldBeAt((double X, double Y) at, double x, double y)
    {
        Math.Abs(at.X - x).Should().BeLessThan(1e-9);
        Math.Abs(at.Y - y).Should().BeLessThan(1e-9);
    }

    private Task MigrateAsync() => new M_202612251400_SchematicPartsOnGrid(store: Store, files: Files, entityFiles: EntityFiles).UpAsync(CancellationToken.None);

    [Fact]
    public async Task A_loose_part_goes_to_the_grid_with_its_texts_and_a_second_run_changes_nothing()
    {
        await SeedAsync("design", Lines(Capacitor("B3", "103.51878485913083", "118.68318499332952"), Designator("B3", "104.15378485913084", "121.22318499332953"), Label));

        for (var run = 1; run <= 2; run++)
        {
            await MigrateAsync();

            var records = await ReadAsync("design");
            ShouldBeAt(At(records, "B3", "insertPoint"), 104.14, 118.11);
            // The text keeps its place beside the part.
            ShouldBeAt(At(records, "B31", "insertPoint"), 104.775, 120.65);
            ShouldBeAt(At(records, "B31", "alignmentPoint"), 104.775, 120.65);
            records.Should().Contain(Label);

            using var session = Store.OpenSession();
            var cell = (await session.LoadAsync<DrawingCell>("DrawingCells/design/g/1B:40:0:0"))!;
            var content = (await session.LoadAsync<DrawingContent>("DrawingContents/design"))!;
            cell.Bytes.Should().Be(Encoding.UTF8.GetByteCount(records));
            content.Version.Should().Be(8);
            cell.Version.Should().Be(8);
            (await session.LoadAsync<Drawing>("Drawings/design"))!.ContentBytes.Should().Be(content.Bytes);
            // The block's own cell was right.
            (await session.LoadAsync<DrawingCell>("DrawingCells/design/g/9E:40:0:0"))!.Version.Should().Be(5);
        }
    }

    [Fact]
    public async Task A_part_that_is_joined_or_would_be_or_that_the_grid_cannot_take_stays()
    {
        var sheets = new Dictionary<string, string>
        {
            ["ongrid"] = Lines(Capacitor("B3", "104.14", "118.11"), Label),
            // A wire that ends on its upper pin, off the grid with it.
            ["wired"] = Lines(Capacitor("B3", "10.5", "10.5"), Wire("10.5", "14.31", "20.5", "14.31")),
            // At (10.16, 10.16) its upper pin would come to lie on a wire it is not joined to.
            ["beside"] = Lines(Capacitor("B3", "10.5", "10.5"), Wire("5.08", "13.97", "20.32", "13.97")),
            // Turned by 30 degrees, its two pins are no whole steps apart.
            ["turned"] = Lines(Capacitor("B3", "10.5", "10.5", ",\"rotation\":0.5235987755982988")),
        };
        foreach (var (key, records) in sheets) await SeedAsync(key, records);
        var symbol = Lines(Capacitor("B3", "10.5", "10.5"));
        await SeedAsync("symbol", symbol, EMercatorDrawingKind.PcbSymbol);

        await MigrateAsync();

        foreach (var (key, records) in sheets) (await ReadAsync(key)).Should().Be(records);
        (await ReadAsync("symbol")).Should().Be(symbol);
        using var session = Store.OpenSession();
        (await session.LoadAsync<DrawingContent>("DrawingContents/wired"))!.Version.Should().Be(7);
    }
}

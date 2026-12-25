using System.IO.Compression;
using System.Text;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Migrations;
using Mercator.Services;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// #944: a value typed on a sheet becomes the part's own, and a shipped footprint's guides leave the copper, in live content and in a snapshot.
/// RavenDB only: no other store ever held such data.
/// </summary>
public sealed class PcbValuesMigrationTests : RavenSparkTestDriver
{
    private readonly DirectoryInfo packs = Directory.CreateTempSubdirectory("mercator-guides-");

    public override async Task DisposeAsync()
    {
        await base.DisposeAsync();
        packs.Delete(recursive: true);
    }

    // The layers: top copper, fab, and a design's board edge. The blocks: a sheet, a board, and two footprints.
    private const string Head = """
        {"32":{"$t":"Layer","name":"F.Cu","pcb":{"$t":"PcbLayer","role":1}},
        "36":{"$t":"Layer","name":"F.Fab","pcb":{"$t":"PcbLayer","role":8}},
        "3A":{"$t":"Layer","name":"Edge.Cuts","pcb":{"$t":"PcbLayer","role":12}},
        "50":{"$t":"BlockRecord","name":"Trimmer"},
        "51":{"$t":"BlockRecord","name":"My trimmer"},
        "52":{"$t":"BlockRecord","name":"Something of mine"},
        "1F200000000003":{"$t":"PcbComponent","id":3,"name":"R","parameters":[{"$t":"PcbParameter","name":"Value","value":"R"}]},
        "1F200000000004":{"$t":"PcbComponent","id":4,"name":"BC547","parameters":[{"$t":"PcbParameter","name":"Value","value":"{MPN or DEVICE}"}]}}
        """;

    // The trimmer's guide circle and note, the edge it draws, and copper that belongs there.
    private const string Shapes = """
        [{"kind":2,"role":15,"points":[0,0],"radius":1.8},{"kind":5,"role":15,"points":[0,-3],"text":"Wiper é"},{"kind":3,"role":15,"points":[0,0,1,2],"radius":0},
        {"kind":0,"role":12,"points":[-1,2,1,2]},{"kind":0,"role":1,"points":[0,0,0,1]},{"kind":0,"role":15,"points":[0,0,0,1]}]
        """;

    private static string Footprint(string owner, string guides, string edge) => """
        ["A|owner|",{"$t":"Circle","$k":0,"owner":{"$h":"|owner|"},"layer":{"$h":"|guides|"},"center":{"$t":"XYZ","x":0,"y":0,"z":0},"radius":1.8}]
        ["B|owner|",{"$t":"TextEntity","$k":1,"owner":{"$h":"|owner|"},"layer":{"$h":"|guides|"},"insertPoint":{"$t":"XYZ","x":0,"y":-3,"z":0},"value":"Wiper é"}]
        ["C|owner|",{"$t":"LwPolyline","$k":2,"owner":{"$h":"|owner|"},"layer":{"$h":"|guides|"},"vertices":[{"location":{"x":0,"y":0}},{"location":{"x":1,"y":0}},{"location":{"x":1,"y":2}},{"location":{"x":0,"y":2}}]}]
        ["D|owner|",{"$t":"Line","$k":3,"owner":{"$h":"|owner|"},"layer":{"$h":"|edge|"},"startPoint":{"$t":"XYZ","x":-1,"y":2,"z":0},"endPoint":{"$t":"XYZ","x":1,"y":2,"z":0}}]
        """.Replace("|owner|", owner).Replace("|guides|", guides).Replace("|edge|", edge);

    // Copper of the footprint's own, and a circle that the user drew on the copper: neither moves.
    private static string Copper(string owner) => """
        ["E|owner|",{"$t":"Line","$k":4,"owner":{"$h":"|owner|"},"layer":{"$h":"32"},"startPoint":{"$t":"XYZ","x":0,"y":0,"z":0},"endPoint":{"$t":"XYZ","x":0,"y":1,"z":0}}]
        ["F|owner|",{"$t":"Circle","$k":5,"owner":{"$h":"|owner|"},"layer":{"$h":"32"},"center":{"$t":"XYZ","x":0,"y":0,"z":0},"radius":0.5}]
        """.Replace("|owner|", owner);

    // R1: typed on both gates' sheet text, with a footprint. R2: the component's name shown. Q1: its placeholder filled. R3: its own value shown.
    private static string Parts(string typed, string shownOnBoard) => """
        ["90",{"$t":"Insert","$k":6,"owner":{"$h":"60"},"pcb":{"$t":"PcbShape","part":{"$t":"PcbPart","id":1,"component":3,"designator":"R1","gate":"A"|typed|}},"attributes":[{"$h":"91","$t":"AttributeEntity"}]}]
        ["91",{"$t":"AttributeEntity","tagName":"VALUE","value":"5k1"}]
        ["92",{"$t":"Insert","$k":7,"owner":{"$h":"61"},"pcb":{"$t":"PcbShape","part":{"$t":"PcbPart","id":1,"component":3,"designator":"R1"|typed|}},"attributes":[{"$h":"93","$t":"AttributeEntity"}]}]
        ["93",{"$t":"AttributeEntity","tagName":"VALUE","value":"|shownOnBoard|"}]
        ["94",{"$t":"Insert","$k":8,"pcb":{"$t":"PcbShape","part":{"$t":"PcbPart","id":2,"component":3,"designator":"R2","gate":"A"}},"attributes":[{"$h":"95","$t":"AttributeEntity"}]}]
        ["95",{"$t":"AttributeEntity","tagName":"VALUE","value":"R"}]
        ["96",{"$t":"Insert","$k":9,"pcb":{"$t":"PcbShape","part":{"$t":"PcbPart","id":3,"component":4,"designator":"Q1","gate":"A"}},"attributes":[{"$h":"97","$t":"AttributeEntity"}]}]
        ["97",{"$t":"AttributeEntity","tagName":"VALUE","value":"BC547"}]
        ["98",{"$t":"Insert","$k":10,"pcb":{"$t":"PcbShape","part":{"$t":"PcbPart","id":4,"component":3,"designator":"R3","gate":"A","parameters":[{"$t":"PcbParameter","name":"Value","value":"1k"}]}},"attributes":[{"$h":"99","$t":"AttributeEntity"}]}]
        ["99",{"$t":"AttributeEntity","tagName":"VALUE","value":"1k"}]
        """.Replace("|typed|", typed).Replace("|shownOnBoard|", shownOnBoard);

    private const string Own = ""","parameters":[{"$t":"PcbParameter","name":"Value","value":"5k1"}]""";

    private static string Lines(params string[] parts) => string.Join('\n', parts).ReplaceLineEndings("\n") + "\n";

    private static MemoryStream Gzip(string text)
    {
        var stream = new MemoryStream();
        using (var deflate = new GZipStream(stream, CompressionLevel.Fastest, leaveOpen: true)) deflate.Write(Encoding.UTF8.GetBytes(text));
        stream.Position = 0;
        return stream;
    }

    private async Task SeedAsync(Drawing drawing, string key, string records)
    {
        using var session = Store.OpenAsyncSession();
        var size = Gzip(records).Length;
        drawing.ContentBytes = size;
        await session.StoreAsync(drawing, $"Drawings/{key}");
        await session.StoreAsync(new DrawingContent { DrawingId = $"Drawings/{key}", Generation = "g", Version = 7, Bytes = size }, $"DrawingContents/{key}");
        await session.StoreAsync(new DrawingContent { DrawingId = $"Drawings/{key}", Generation = "snap-1", Version = 5, Bytes = size }, $"DrawingContents/{key}/snap-1");
        foreach (var generation in new[] { "g", "snap-1" })
        {
            await session.StoreAsync(new DrawingChunk { DrawingId = $"Drawings/{key}", Generation = generation, Key = "0", Json = Head }, $"DrawingChunks/{key}/{generation}/0");
            var id = $"DrawingCells/{key}/{generation}/pack:0";
            await session.StoreAsync(new DrawingCell { DrawingId = $"Drawings/{key}", Generation = generation, Cell = "pack:0", Version = 5, Bytes = Encoding.UTF8.GetByteCount(records), GzipBytes = size }, id);
            session.Advanced.Attachments.Store(id, DrawingCell.RecordsAttachment, Gzip(records), "application/gzip");
        }
        await session.SaveChangesAsync();
    }

    private async Task<(string Records, long Version)> ReadAsync(string key, string generation)
    {
        using var session = Store.OpenAsyncSession();
        var id = $"DrawingCells/{key}/{generation}/pack:0";
        var cell = await session.LoadAsync<DrawingCell>(id);
        using var attachment = await session.Advanced.Attachments.GetAsync(id, DrawingCell.RecordsAttachment);
        using var reader = new StreamReader(new GZipStream(attachment.Stream, CompressionMode.Decompress), Encoding.UTF8);
        return (await reader.ReadToEndAsync(), cell.Version);
    }

    private async Task PackAsync()
    {
        await WriteAsync("index.json.gz", """{"files":[{"source":"kicad","library":"Pots","path":"pots.json.gz"}],"entries":[{"kind":"footprint","source":"kicad","library":"Pots","name":"Trimmer"}]}""");
        await WriteAsync("pots.json.gz", """{"footprints":[{"name":"Trimmer","shapes":|shapes|}]}""".Replace("|shapes|", Shapes));

        async Task WriteAsync(string name, string json)
        {
            await using var file = File.Create(Path.Combine(packs.FullName, name));
            await Gzip(json).CopyToAsync(file);
        }
    }

    private Task MigrateAsync() => new M_202612242000_PcbValuesAndGuides(raven: Store, packs: Options.Create(new MercatorPcbPacks { Folder = packs.FullName })).UpAsync(CancellationToken.None);

    [Fact]
    public async Task Guides_leave_the_copper_and_typed_values_are_the_parts_own_and_a_second_run_changes_nothing()
    {
        await PackAsync();
        await SeedAsync(new Drawing { Name = "My trimmer", CreatedBy = "users/alice", Kind = EMercatorDrawingKind.PcbFootprint, Upstream = "kicad/Pots:Trimmer" }, "footprint", Lines(Footprint("17", "32", "32"), Copper("17")));
        // The block by the shipped name, by the name its owner gave the footprint, and a block that is no copy: its circle stays.
        await SeedAsync(new Drawing { Name = "Lamp", CreatedBy = "users/alice", Kind = EMercatorDrawingKind.PcbDesign }, "design",
            Lines(Parts("", "R"), Footprint("50", "32", "32"), Copper("50"), Footprint("51", "32", "32"), Footprint("52", "32", "32")));

        var footprint = Lines(Footprint("17", "36", "3A"), Copper("17"));
        var design = Lines(Parts(Own, "5k1"), Footprint("50", "36", "3A"), Copper("50"), Footprint("51", "36", "3A"), Footprint("52", "32", "32"));
        for (var run = 1; run <= 2; run++)
        {
            await MigrateAsync();
            foreach (var (key, expected) in new[] { ("footprint", footprint), ("design", design) })
            {
                (await ReadAsync(key, "g")).Should().Be((expected, 8L));
                (await ReadAsync(key, "snap-1")).Should().Be((expected, 5L));
            }
        }
    }

    [Fact]
    public async Task Without_the_packs_the_values_are_still_corrected()
    {
        await SeedAsync(new Drawing { Name = "Lamp", Kind = EMercatorDrawingKind.PcbDesign }, "design", Lines(Parts("", "R"), Footprint("50", "32", "32")));
        await MigrateAsync();
        (await ReadAsync("design", "g")).Records.Should().Be(Lines(Parts(Own, "5k1"), Footprint("50", "32", "32")));
    }

    [Fact]
    public Task Without_RavenDB_it_does_nothing() => new M_202612242000_PcbValuesAndGuides(raven: null, packs: null).UpAsync(CancellationToken.None);
}

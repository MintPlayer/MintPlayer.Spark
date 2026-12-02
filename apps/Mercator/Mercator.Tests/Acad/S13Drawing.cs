using System.Diagnostics;
using System.Globalization;
using System.IO.Compression;
using Mercator.Cad;
using Mercator.Cad.Blocks;
using Mercator.Cad.Entities;
using Mercator.Cad.Io;
using Mercator.Cad.Io.Dwg;
using Mercator.Cad.Io.Dxf;
using Mercator.Cad.Math;
using Mercator.Cad.Tables;
using Xunit.Abstractions;

namespace Mercator.Tests.Acad;

/// <summary>
/// Spike S13 (docs/mercator_PRD.md §5): the drawing our TypeScript DWG reader opens in a Web Worker. A million entities
/// in <c>syntheticSurvey</c>'s mix (libs/mercator/core/src/synthetic.ts): lines, bulge polylines, arcs, circles, labels,
/// and survey points as inserts of a point block carrying the number, code and height as attributes. It is written by
/// our library's C# build as R2018 and as R2004 into <c>MERCATOR_S13_OUT</c>. Run it with
/// <c>MERCATOR_BENCH=1 MERCATOR_S13_OUT=&lt;dir&gt; dotnet test --filter FullyQualifiedName~S13Drawing</c>;
/// <c>MERCATOR_S13_COUNT</c> changes the count.
/// <para>
/// A document made anew has no default entries or handles yet (they come with Stage 2's export, D9), so the drawing
/// starts from the S4 corpus's <c>line.dxf</c> (ezdxf's defaults), with its model space emptied, and numbers each new
/// object from the handle seed itself.
/// </para>
/// </summary>
public sealed class S13Drawing(ITestOutputHelper output)
{
    private static readonly string[] Layers = ["0", "GEBOUW", "PERCEEL", "WEG", "BOORDSTEEN", "AFWATERING", "PUNTEN", "TEKST"];
    private static readonly string[] Codes = ["GEB", "PER", "BS", "RI", "BOOM", "PAAL", "KST", "PT"];

    [BenchmarkFact]
    public void Writes_the_million_entity_drawing()
    {
        // The directory to write into.
        var directory = Environment.GetEnvironmentVariable("MERCATOR_S13_OUT") ?? "";
        directory.Should().NotBeEmpty();
        Directory.CreateDirectory(directory);
        var count = int.Parse(Environment.GetEnvironmentVariable("MERCATOR_S13_COUNT") ?? "1000000", CultureInfo.InvariantCulture);
        foreach (var version in new[] { ACadVersion.AC1032, ACadVersion.AC1018 })
        {
            var stopwatch = Stopwatch.StartNew();
            // A fresh document per version: a writer may change the document it writes.
            var document = Survey(count);
            document.header.version = version;
            var path = Path.Combine(directory, $"s13_{count}_{version}.dwg");
            var result = DwgwriterModule.writeDwg(document, new DwgWriterConfiguration());
            foreach (var notification in result.notifications.Where(n => n.type == NotificationType.Error))
                output.WriteLine($"{version}: {notification.message}");
            File.WriteAllBytes(path, result.data);
            output.WriteLine($"{path}: {result.data.Length:N0} bytes in {stopwatch.Elapsed.TotalSeconds:F1} s");
        }
    }

    /// <summary>A small drawing reads back with every entity it was written with, so the bench's output is a drawing.</summary>
    [Fact]
    public void A_small_survey_reads_back_whole()
    {
        var document = Survey(1000);
        var entities = document.modelSpace()!.entities.Count;
        foreach (var version in new[] { ACadVersion.AC1032, ACadVersion.AC1018 })
        {
            document.header.version = version;
            var written = DwgwriterModule.writeDwg(document, new DwgWriterConfiguration());
            // The template's materials are unknown objects read from a DXF, which a DWG leaves out (opaquewriting.pg).
            written.notifications.Select(n => n.message).Should().Equal(
                "MATERIAL was read from a DXF AC1032 and is written only to that format and version; left out");
            var back = DwgreaderModule.readDwg(written.data);
            back.notifications.Where(n => n.type is NotificationType.Error or NotificationType.Warning).Should().BeEmpty();
            back.document.modelSpace()!.entities.Count.Should().Be(entities);
            back.document.modelSpace()!.entities.OfType<Insert>().Should().AllSatisfy(i => i.attributes.Count.Should().Be(3));
        }
    }

    // The survey: a new block of 100 m every 200 entities, at Lambert 72 magnitudes (D10), as syntheticSurvey draws it.
    private static CadDocument Survey(int count)
    {
        var random = new Random(1972);
        var document = Template();
        var handles = new Handles(document);
        var model = document.modelSpace()!;
        var layers = new Dictionary<string, Layer>();
        foreach (var name in Layers)
        {
            var layer = document.layers.get(name);
            if (layer is null)
            {
                // A new layer has no linetype in our model (ACadSharp's has Continuous).
                layer = handles.Own(new Layer(name)
                {
                    lineType = document.lineTypes.get("Continuous"),
                });
                document.layers.add(layer);
            }
            layers[name] = layer;
        }
        var point = PointBlock(handles);
        document.blockRecords.add(point);
        var bx = 0.0;
        var by = 0.0;
        for (var i = 0; i < count; i++)
        {
            if (i % 200 == 0)
            {
                bx = 150_000 + random.NextDouble() * 4_900;
                by = 170_000 + random.NextDouble() * 4_900;
            }
            var x = bx + random.NextDouble() * 100;
            var y = by + random.NextDouble() * 100;
            var layer = layers[Layers[random.Next(Layers.Length)]];
            var r = random.NextDouble();
            Entity entity;
            if (r < 0.35)
            {
                var angle = random.NextDouble() * Math.PI * 2;
                var length = 1 + random.NextDouble() * 25;
                entity = new Line
                {
                    startPoint = new XYZ(x, y, 0),
                    endPoint = new XYZ(x + length * Math.Cos(angle), y + length * Math.Sin(angle), 0),
                };
            }
            else if (r < 0.55)
            {
                var polyline = new LwPolyline
                {
                    isClosed = random.NextDouble() < 0.4,
                };
                var px = x;
                var py = y;
                var n = 4 + random.Next(5);
                for (var v = 0; v < n; v++)
                {
                    polyline.vertices.Add(new LwPolylineVertex(new XY(px, py))
                    {
                        bulge = random.NextDouble() < 0.15 ? (random.NextDouble() - 0.5) * 0.8 : 0,
                    });
                    px += (random.NextDouble() - 0.5) * 20;
                    py += (random.NextDouble() - 0.5) * 20;
                }
                entity = polyline;
            }
            else if (r < 0.65)
            {
                var start = random.NextDouble() * Math.PI * 2;
                entity = new Arc
                {
                    center = new XYZ(x, y, 0),
                    radius = 0.5 + random.NextDouble() * 15,
                    startAngle = start,
                    endAngle = start + 0.2 + random.NextDouble() * 3,
                };
            }
            else if (r < 0.7)
            {
                entity = new Circle
                {
                    center = new XYZ(x, y, 0),
                    radius = 0.1 + random.NextDouble() * 3,
                };
            }
            else if (r < 0.9)
            {
                layer = layers["PUNTEN"];
                var insert = new Insert
                {
                    block = point,
                    insertPoint = new XYZ(x, y, 10 + random.NextDouble() * 20),
                };
                var values = new[]
                {
                    i.ToString(CultureInfo.InvariantCulture),
                    Codes[random.Next(Codes.Length)],
                    insert.insertPoint.z.ToString("F3", CultureInfo.InvariantCulture),
                };
                // The attributes as the block's definitions place them, moved to the insert.
                foreach (var (definition, value) in point.entities.OfType<AttributeDefinition>().Zip(values))
                {
                    var attribute = handles.Own(new AttributeEntity
                    {
                        tagName = definition.tagName,
                        value = value,
                        height = definition.height,
                        insertPoint = new XYZ(definition.insertPoint.x + insert.insertPoint.x,
                            definition.insertPoint.y + insert.insertPoint.y, definition.insertPoint.z + insert.insertPoint.z),
                        layer = layer,
                    });
                    attribute.owner = insert;
                    insert.attributes.Add(attribute);
                }
                insert.seqend = handles.Own(new Seqend { layer = layer });
                insert.seqend.owner = insert;
                entity = insert;
            }
            else
            {
                layer = layers["TEKST"];
                entity = new TextEntity
                {
                    insertPoint = new XYZ(x, y, 0),
                    value = $"{Codes[random.Next(Codes.Length)]} {(random.NextDouble() * 100).ToString("F2", CultureInfo.InvariantCulture)}",
                    height = 0.25 + random.NextDouble() * 1.5,
                    rotation = random.NextDouble() < 0.3 ? random.NextDouble() * Math.PI : 0,
                };
            }
            entity.layer = layer;
            entity.owner = model;
            model.entities.Add(handles.Own(entity));
        }
        handles.Close();
        return document;
    }

    // A survey point's block: a small circle, with the number, code and height as attributes beside it.
    private static BlockRecord PointBlock(Handles handles)
    {
        var record = handles.Own(new BlockRecord("PT"));
        handles.Own(record.begin);
        handles.Own(record.end);
        // The block holds non-constant attribute definitions: the writers write the block's own flag.
        record.blockFlags = BlockTypeFlags.NonConstantAttributeDefinitions;
        var layer = handles.Document.layers.get("0");
        var circle = handles.Own(new Circle
        {
            radius = 0.1,
            layer = layer,
        });
        circle.owner = record;
        record.entities.Add(circle);
        var tags = new[] { "NUMBER", "CODE", "HEIGHT" };
        for (var i = 0; i < tags.Length; i++)
        {
            var definition = handles.Own(new AttributeDefinition
            {
                tagName = tags[i],
                prompt = tags[i],
                value = "",
                height = 0.2,
                insertPoint = new XYZ(0.2, 0.2 - 0.3 * i, 0),
                layer = layer,
            });
            definition.owner = record;
            record.entities.Add(definition);
        }
        return record;
    }

    // ezdxf's R2018 sample of a line, its model space emptied: the tables, layouts and dictionaries a drawing needs.
    private static CadDocument Template()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "MintPlayer.Spark.slnx")))
            directory = directory.Parent;
        using var archive = ZipFile.OpenRead(Path.Combine(directory!.FullName, "libs", "mercator", "cad", "conformance", "s4-samples.zip"));
        using var stream = archive.GetEntry("line.dxf")!.Open();
        using var copy = new MemoryStream();
        stream.CopyTo(copy);
        var document = DxfreaderModule.readDxf(copy.ToArray()).document;
        document.modelSpace()!.entities.Clear();
        return document;
    }

    // New objects' handles, from the document's seed up; Close moves the seed past them.
    private sealed class Handles(CadDocument document)
    {
        private long next = document.header.handleSeed;

        public CadDocument Document => document;

        public T Own<T>(T value) where T : CadObject
        {
            value.handle = next++;
            return value;
        }

        public void Close() => document.header.handleSeed = next;
    }
}

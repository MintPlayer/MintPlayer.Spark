using System.Diagnostics;
using System.Globalization;
using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.IO;
using ACadSharp.Tables;
using CSMath;
using Xunit.Abstractions;

namespace Mercator.Tests.Acad;

/// <summary>
/// Spike S13 (docs/mercator_PRD.md §5): the drawing our TypeScript DWG reader opens in a Web Worker. A million entities
/// in <c>syntheticSurvey</c>'s mix (libs/mercator/core/src/synthetic.ts): lines, bulge polylines, arcs, circles, labels,
/// and survey points as inserts of a point block carrying the number, code and height as attributes. It is written as
/// R2018 and as R2004 into <c>MERCATOR_S13_OUT</c>. Run it with
/// <c>MERCATOR_BENCH=1 MERCATOR_S13_OUT=&lt;dir&gt; dotnet test --filter FullyQualifiedName~S13Drawing</c>;
/// <c>MERCATOR_S13_COUNT</c> changes the count.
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
            document.Header.Version = version;
            var path = Path.Combine(directory, $"s13_{count}_{version}.dwg");
            using (var stream = File.Create(path))
            {
                var configuration = new DwgWriterConfiguration
                {
                    CloseStream = false,
                };
                DwgWriter.Write(stream, document, configuration, (_, e) =>
                {
                    if (e.NotificationType == NotificationType.Error) output.WriteLine($"{version}: {e.Message}");
                });
            }
            output.WriteLine($"{path}: {new FileInfo(path).Length:N0} bytes in {stopwatch.Elapsed.TotalSeconds:F1} s");
        }
    }

    // The survey: a new block of 100 m every 200 entities, at Lambert 72 magnitudes (D10), as syntheticSurvey draws it.
    private static CadDocument Survey(int count)
    {
        var random = new Random(1972);
        var document = new CadDocument();
        var layers = new Dictionary<string, Layer>();
        foreach (var name in Layers)
        {
            if (!document.Layers.TryGetValue(name, out var layer))
            {
                layer = new Layer(name);
                document.Layers.Add(layer);
            }
            layers[name] = layer;
        }
        // The point block in the document, and a detached twin the inserts are made from: an insert of a block that is
        // in a document clones the block. Adding the insert swaps the twin for the document's block, by name.
        document.BlockRecords.Add(PointBlock());
        var pointTemplate = PointBlock();
        var entities = new List<Entity>(count);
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
                    StartPoint = new XYZ(x, y, 0),
                    EndPoint = new XYZ(x + length * Math.Cos(angle), y + length * Math.Sin(angle), 0),
                };
            }
            else if (r < 0.55)
            {
                var polyline = new LwPolyline
                {
                    IsClosed = random.NextDouble() < 0.4,
                };
                var px = x;
                var py = y;
                var n = 4 + random.Next(5);
                for (var v = 0; v < n; v++)
                {
                    var vertex = new LwPolyline.Vertex(new XY(px, py))
                    {
                        Bulge = random.NextDouble() < 0.15 ? (random.NextDouble() - 0.5) * 0.8 : 0,
                    };
                    polyline.Vertices.Add(vertex);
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
                    Center = new XYZ(x, y, 0),
                    Radius = 0.5 + random.NextDouble() * 15,
                    StartAngle = start,
                    EndAngle = start + 0.2 + random.NextDouble() * 3,
                };
            }
            else if (r < 0.7)
            {
                entity = new Circle
                {
                    Center = new XYZ(x, y, 0),
                    Radius = 0.1 + random.NextDouble() * 3,
                };
            }
            else if (r < 0.9)
            {
                var point = new Insert(pointTemplate)
                {
                    InsertPoint = new XYZ(x, y, 10 + random.NextDouble() * 20),
                };
                layer = layers["PUNTEN"];
                point.Attributes[0].Value = i.ToString(CultureInfo.InvariantCulture);
                point.Attributes[1].Value = Codes[random.Next(Codes.Length)];
                point.Attributes[2].Value = point.InsertPoint.Z.ToString("F3", CultureInfo.InvariantCulture);
                foreach (var attribute in point.Attributes)
                {
                    attribute.InsertPoint += point.InsertPoint;
                    attribute.Layer = layer;
                }
                entity = point;
            }
            else
            {
                layer = layers["TEKST"];
                entity = new TextEntity
                {
                    InsertPoint = new XYZ(x, y, 0),
                    Value = $"{Codes[random.Next(Codes.Length)]} {(random.NextDouble() * 100).ToString("F2", CultureInfo.InvariantCulture)}",
                    Height = 0.25 + random.NextDouble() * 1.5,
                    Rotation = random.NextDouble() < 0.3 ? random.NextDouble() * Math.PI : 0,
                };
            }
            entity.Layer = layer;
            entities.Add(entity);
        }
        foreach (var entity in entities)
        {
            document.Entities.Add(entity);
        }
        return document;
    }

    // A survey point's block: a small circle, with the number, code and height as attributes beside it.
    private static BlockRecord PointBlock()
    {
        var block = new BlockRecord("PT");
        block.Entities.Add(new Circle
        {
            Radius = 0.1,
        });
        var tags = new[] { "NUMBER", "CODE", "HEIGHT" };
        for (var i = 0; i < tags.Length; i++)
        {
            block.Entities.Add(new AttributeDefinition
            {
                Tag = tags[i],
                Prompt = tags[i],
                Value = "",
                Height = 0.2,
                InsertPoint = new XYZ(0.2, 0.2 - 0.3 * i, 0),
            });
        }
        return block;
    }
}

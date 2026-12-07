using System.Globalization;
using System.Text;

namespace Mercator.Services;

/// <summary>A shape of a starter item, in the item's own frame: its hotspot is the origin (styles PRD D46).</summary>
internal abstract record StarterShape;

internal sealed record StarterLine(double X1, double Y1, double X2, double Y2) : StarterShape;

internal sealed record StarterCircle(double X, double Y, double Radius) : StarterShape;

/// <summary>An arc counter-clockwise from <see cref="From"/> to <see cref="To"/>, in degrees.</summary>
internal sealed record StarterArc(double X, double Y, double Radius, double From, double To) : StarterShape;

internal sealed record StarterPolyline((double X, double Y)[] Points, bool Closed) : StarterShape;

/// <summary>A filled triangle or quadrilateral; its corners are given in perimeter order.</summary>
internal sealed record StarterSolid((double X, double Y)[] Corners) : StarterShape;

/// <summary>A POINT with MERCATOR_STYLE <c>role</c> <c>hotspot</c> or <c>snap</c> (D23).</summary>
internal sealed record StarterMarker(double X, double Y, string Role) : StarterShape;

/// <summary>
/// One item of the starter style drawing (D23): a layer, named as the item, carrying MERCATOR_STYLE <c>kind</c>,
/// <c>size</c>, <c>display</c>, <c>rotatable</c> and <c>north</c>. A print-size item is drawn in millimetres, a
/// real-world one in metres.
/// </summary>
internal sealed record StarterItem(string Name, string Kind, string Size, string Display, bool Rotatable, bool North, int Color, IReadOnlyList<StarterShape> Shapes);

/// <summary>
/// Writes the starter style drawing as DXF text (docs/mercator_styles_symbols_PRD.md D46, S10). Our library's C# build
/// makes no default document (its tables and objects come from <c>new-drawing.dxf</c>, as the viewer's New does), so this
/// splices the items into that template, at the group level: an APPID, a LAYER per item with its MERCATOR_STYLE xdata,
/// and the shapes in model space, from fresh handles. Everything it writes is our own source.
/// </summary>
internal static class StarterDxf
{
    /// <summary>The application id of the style data (<c>STYLE_APP</c> in libs/mercator/cad/src/mercator-xdata.ts).</summary>
    public const string StyleApp = "MERCATOR_STYLE";

    private sealed record Group(int Code, string Value);

    /// <summary>The template's text, embedded from libs/mercator/cad/templates/new-drawing.dxf (Mercator.csproj).</summary>
    internal static string Template()
    {
        using var stream = typeof(StarterDxf).Assembly.GetManifestResourceStream("Mercator.StarterTemplate.dxf")
            ?? throw new InvalidOperationException("The starter's DXF template is not embedded in Mercator.dll.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }

    public static string Build(string template, IReadOnlyList<StarterItem> items)
    {
        var groups = Parse(template);
        var seed = HandleSeed(groups);
        var next = seed;
        string NewHandle() => (next++).ToString("X", CultureInfo.InvariantCulture);

        // Registered application id.
        InsertIntoTable(groups, "APPID", NewHandle, handle =>
        [
            new(0, "APPID"), new(5, handle.Handle), new(330, handle.Table), new(100, "AcDbSymbolTableRecord"),
            new(100, "AcDbRegAppTableRecord"), new(2, StyleApp), new(70, "0"),
        ]);

        // One layer per item, with its settings as xdata.
        foreach (var item in items)
        {
            InsertIntoTable(groups, "LAYER", NewHandle, handle =>
            {
                var records = new List<Group>
                {
                    new(0, "LAYER"), new(5, handle.Handle), new(330, handle.Table), new(100, "AcDbSymbolTableRecord"),
                    new(100, "AcDbLayerTableRecord"), new(2, item.Name), new(70, "0"), new(62, item.Color.ToString(CultureInfo.InvariantCulture)),
                    new(6, "Continuous"), new(370, "-3"), new(390, "13"), new(347, "21"),
                };
                records.Add(new(1001, StyleApp));
                AddPair(records, "kind", item.Kind);
                AddPair(records, "size", item.Size);
                AddPair(records, "display", item.Display);
                AddPair(records, "rotatable", item.Rotatable);
                AddPair(records, "north", item.North);
                return records;
            });
        }

        var modelSpace = BlockRecordHandle(groups, "*Model_Space");
        var entities = new List<Group>();
        foreach (var (item, origin) in Layout(items))
        {
            foreach (var shape in item.Shapes)
                WriteShape(entities, shape, item.Name, origin, NewHandle, modelSpace);
        }
        var at = IndexOfEntitiesEnd(groups);
        groups.InsertRange(at, entities);

        SetHandleSeed(groups, next);
        return Serialize(groups);
    }

    private static void AddPair(List<Group> records, string key, string value)
    {
        records.Add(new(1000, key));
        records.Add(new(1000, value));
    }

    private static void AddPair(List<Group> records, string key, bool value)
    {
        records.Add(new(1000, key));
        records.Add(new(1070, value ? "1" : "0"));
    }

    // ------------------------------------------------------------------ layout

    /// <summary>
    /// Where each item is drawn. Print-size items (millimetres) and real-world ones (metres) have a column band each, a
    /// world band 5,000 units to the right, and a group of one kind is a grid of rows under the one before it.
    /// </summary>
    internal static IEnumerable<(StarterItem Item, (double X, double Y) Origin)> Layout(IReadOnlyList<StarterItem> items)
    {
        var cursor = new Dictionary<string, double> { ["print"] = 0, ["world"] = 0 };
        foreach (var group in items.GroupBy(i => (i.Size, i.Kind)).OrderBy(g => g.Key.Size == "print" ? 0 : 1).ThenBy(g => KindOrder(g.Key.Kind)))
        {
            var world = group.Key.Size == "world";
            var (pitchX, pitchY, columns) = (world, group.Key.Kind) switch
            {
                (false, "lineStyle") => (40.0, 20.0, 4),
                (false, _) => (20.0, 20.0, 8),
                (true, "lineStyle") => (8.0, 4.0, 4),
                (true, _) => (2.0, 2.0, 8),
            };
            var x0 = world ? 5000.0 : 0.0;
            var y = cursor[group.Key.Size];
            var list = group.ToList();
            for (var i = 0; i < list.Count; i++)
                yield return (list[i], (x0 + i % columns * pitchX, y - i / columns * pitchY));
            var rows = (list.Count + columns - 1) / columns;
            cursor[group.Key.Size] = y - rows * pitchY - pitchY;
        }
    }

    private static int KindOrder(string kind) => kind switch { "symbol" => 0, "lineStyle" => 1, _ => 2 };

    // ------------------------------------------------------------------ entities

    private static void WriteShape(List<Group> output, StarterShape shape, string layer, (double X, double Y) origin, Func<string> newHandle, string owner)
    {
        string N(double value) => value.ToString("0.0#####", CultureInfo.InvariantCulture);
        void Begin(string type, string subclass)
        {
            output.Add(new(0, type));
            output.Add(new(5, newHandle()));
            output.Add(new(330, owner));
            output.Add(new(100, "AcDbEntity"));
            output.Add(new(8, layer));
            output.Add(new(100, subclass));
        }
        void Point(int xCode, double x, double y)
        {
            output.Add(new(xCode, N(origin.X + x)));
            output.Add(new(xCode + 10, N(origin.Y + y)));
            output.Add(new(xCode + 20, "0.0"));
        }

        switch (shape)
        {
            case StarterLine line:
                Begin("LINE", "AcDbLine");
                Point(10, line.X1, line.Y1);
                Point(11, line.X2, line.Y2);
                break;
            case StarterCircle circle:
                Begin("CIRCLE", "AcDbCircle");
                Point(10, circle.X, circle.Y);
                output.Add(new(40, N(circle.Radius)));
                break;
            case StarterArc arc:
                Begin("ARC", "AcDbCircle");
                Point(10, arc.X, arc.Y);
                output.Add(new(40, N(arc.Radius)));
                output.Add(new(100, "AcDbArc"));
                output.Add(new(50, N(arc.From)));
                output.Add(new(51, N(arc.To)));
                break;
            case StarterPolyline polyline:
                Begin("LWPOLYLINE", "AcDbPolyline");
                output.Add(new(90, polyline.Points.Length.ToString(CultureInfo.InvariantCulture)));
                output.Add(new(70, polyline.Closed ? "1" : "0"));
                foreach (var (x, y) in polyline.Points)
                {
                    output.Add(new(10, N(origin.X + x)));
                    output.Add(new(20, N(origin.Y + y)));
                }
                break;
            case StarterSolid solid:
                Begin("SOLID", "AcDbTrace");
                // A SOLID's third and fourth corners are swapped against the perimeter; a triangle repeats its last.
                var corners = solid.Corners;
                var stored = corners.Length == 3
                    ? new[] { corners[0], corners[1], corners[2], corners[2] }
                    : new[] { corners[0], corners[1], corners[3], corners[2] };
                for (var i = 0; i < 4; i++)
                    Point(10 + i, stored[i].X, stored[i].Y);
                break;
            case StarterMarker marker:
                Begin("POINT", "AcDbPoint");
                Point(10, marker.X, marker.Y);
                output.Add(new(1001, StyleApp));
                AddPair(output, "role", marker.Role);
                break;
            default:
                throw new InvalidOperationException($"Unknown starter shape {shape.GetType().Name}.");
        }
    }

    // ------------------------------------------------------------------ DXF text

    private static List<Group> Parse(string text)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n');
        var groups = new List<Group>(lines.Length / 2);
        for (var i = 0; i + 1 < lines.Length; i += 2)
            groups.Add(new Group(int.Parse(lines[i].Trim(), CultureInfo.InvariantCulture), lines[i + 1]));
        return groups;
    }

    private static string Serialize(List<Group> groups)
    {
        var builder = new StringBuilder(groups.Count * 12);
        foreach (var group in groups)
        {
            builder.Append(group.Code.ToString(CultureInfo.InvariantCulture).PadLeft(3)).Append('\n');
            builder.Append(group.Value).Append('\n');
        }
        return builder.ToString();
    }

    private static int IndexOfEntitiesEnd(List<Group> groups)
    {
        var section = groups.FindIndex(g => g is { Code: 2, Value: "ENTITIES" });
        return groups.FindIndex(section, g => g is { Code: 0, Value: "ENDSEC" });
    }

    private static long HandleSeed(List<Group> groups)
    {
        var at = groups.FindIndex(g => g is { Code: 9, Value: "$HANDSEED" });
        return long.Parse(groups[at + 1].Value, NumberStyles.HexNumber, CultureInfo.InvariantCulture);
    }

    private static void SetHandleSeed(List<Group> groups, long seed)
    {
        var at = groups.FindIndex(g => g is { Code: 9, Value: "$HANDSEED" });
        groups[at + 1] = new Group(5, seed.ToString("X", CultureInfo.InvariantCulture));
    }

    private static string BlockRecordHandle(List<Group> groups, string name)
    {
        var table = groups.FindIndex(g => g is { Code: 2, Value: "BLOCK_RECORD" });
        for (var i = groups.FindIndex(table, g => g is { Code: 0, Value: "BLOCK_RECORD" }); i >= 0 && i < groups.Count; i++)
        {
            if (groups[i] is { Code: 2 } named && named.Value == name)
            {
                for (var j = i; j >= 0; j--)
                {
                    if (groups[j].Code == 5) return groups[j].Value;
                }
            }
            if (groups[i] is { Code: 0, Value: "ENDTAB" }) break;
        }
        throw new InvalidOperationException($"The template has no block record {name}.");
    }

    /// <summary>Adds a record to the end of the named table and counts it in the table's group 70.</summary>
    private static void InsertIntoTable(List<Group> groups, string table, Func<string> newHandle, Func<(string Handle, string Table), List<Group>> record)
    {
        // The header is the group 2 that follows a (0, TABLE).
        var header = -1;
        for (var i = 1; i < groups.Count; i++)
        {
            if (groups[i] is { Code: 2 } named && named.Value == table && groups[i - 1] is { Code: 0, Value: "TABLE" })
            {
                header = i;
                break;
            }
        }
        if (header < 0) throw new InvalidOperationException($"The template has no table {table}.");

        var tableHandle = groups[header + 1].Value;
        var count = groups.FindIndex(header, g => g.Code == 70);
        groups[count] = new Group(70, (int.Parse(groups[count].Value.Trim(), CultureInfo.InvariantCulture) + 1).ToString(CultureInfo.InvariantCulture));
        var end = groups.FindIndex(header, g => g is { Code: 0, Value: "ENDTAB" });
        groups.InsertRange(end, record((newHandle(), tableHandle)));
    }
}

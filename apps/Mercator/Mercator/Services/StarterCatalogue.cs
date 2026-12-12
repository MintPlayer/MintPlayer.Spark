namespace Mercator.Services;

/// <summary>
/// The items of the starter style drawing (docs/mercator_styles_symbols_PRD.md D46), drawn by us: nothing is taken from
/// Pythagoras' or Autodesk's libraries, only the list of what a surveyor expects (Pythagoras' point styles, from its help's
/// "Tabblad Punt"; the survey symbols and the line styles and fills D46 names). The names are the items' names in the
/// style drawing, as data, in English. Print-size items are in millimetres on paper, real-world ones in metres (D4).
/// <para>
/// A symbol has exactly one hotspot, a line style two (the ends of one repeating segment, along +X) and a pattern two, on
/// opposite corners of its tile (D3, D23).
/// </para>
/// </summary>
internal static class StarterCatalogue
{
    /// <summary>The style drawing's name: its group (D23).</summary>
    public const string GroupName = "Starter styles";

    public static IReadOnlyList<StarterItem> Items { get; } = Build();

    private static StarterMarker Hotspot(double x = 0, double y = 0) => new(x, y, "hotspot");

    private static StarterLine Line(double x1, double y1, double x2, double y2) => new(x1, y1, x2, y2);

    private static StarterCircle Circle(double x, double y, double radius) => new(x, y, radius);

    /// <summary>A filled disc as fan of quadrilaterals around its centre: a SOLID has at most four corners.</summary>
    private static IEnumerable<StarterShape> Disc(double x, double y, double radius, int sides = 12)
    {
        (double X, double Y) On(int k) => (x + radius * Math.Cos(2 * Math.PI * k / sides), y + radius * Math.Sin(2 * Math.PI * k / sides));
        for (var k = 0; k < sides; k += 2)
            yield return new StarterSolid([(x, y), On(k), On(k + 1), On(k + 2)]);
    }

    private static StarterSolid Quad(double x1, double y1, double x2, double y2, double x3, double y3, double x4, double y4)
        => new([(x1, y1), (x2, y2), (x3, y3), (x4, y4)]);

    private static StarterPolyline Closed(params (double X, double Y)[] points) => new(points, true);

    private static StarterItem Symbol(string name, string size, string display, bool rotatable, int color, IEnumerable<StarterShape> shapes, bool north = false)
        => new(name, "symbol", size, display, rotatable, north, color, [Hotspot(), .. shapes]);

    private static StarterItem LineStyle(string name, string size, double period, int color, params StarterShape[] shapes)
        => new(name, "lineStyle", size, "printed", false, false, color, [Hotspot(0, 0), Hotspot(period, 0), .. shapes]);

    private static StarterItem Pattern(string name, double width, double height, int color, params StarterShape[] shapes)
        => new(name, "pattern", "print", "printed", false, false, color, [Hotspot(0, 0), Hotspot(width, height), .. shapes]);

    private static List<StarterItem> Build()
    {
        var items = new List<StarterItem>();

        // Point styles of Pythagoras' point tab (Kruis, X-kruis, Maatpunt, Rond punt, Rechthoekig punt, Driehoekspunt), each
        // open and filled where it has both. 3 mm on paper, never smaller than about 8 px on screen.
        items.AddRange(
        [
            // "Cross point", not "Cross": an item's name is its layer's, and the hatch pattern below is "Cross".
            Symbol("Cross point", "print", "printedMin", true, 7, [Line(-1.5, 0, 1.5, 0), Line(0, -1.5, 0, 1.5)]),
            Symbol("X cross", "print", "printedMin", true, 7, [Line(-1.1, -1.1, 1.1, 1.1), Line(-1.1, 1.1, 1.1, -1.1)]),
            Symbol("Measuring point", "print", "printedMin", true, 7, [Circle(0, 0, 1.5), Line(-2.5, 0, 2.5, 0), Line(0, -2.5, 0, 2.5)]),
            Symbol("Round", "print", "printedMin", false, 7, Disc(0, 0, 1)),
            Symbol("Round open", "print", "printedMin", false, 7, [Circle(0, 0, 1)]),
            Symbol("Square", "print", "printedMin", true, 7, [Quad(-1, -1, 1, -1, 1, 1, -1, 1)]),
            Symbol("Square open", "print", "printedMin", true, 7, [Closed((-1, -1), (1, -1), (1, 1), (-1, 1))]),
            Symbol("Triangle", "print", "printedMin", true, 7, [Closed((0, 1.15), (-1, -0.58), (1, -0.58))]),
            Symbol("Triangle filled", "print", "printedMin", true, 7, [new StarterSolid([(0, 1.15), (-1, -0.58), (1, -0.58)])]),
            Symbol("North arrow", "print", "printed", false, 7,
                [Line(0, 0, 0, 8), new StarterSolid([(0, 8), (-1.2, 4.5), (1.2, 4.5)])],
                north: true),
        ]);

        // Survey symbols: 4 mm or so on paper, kept readable on screen. The manhole is a real 0.6 m cover.
        items.AddRange(
        [
            Symbol("Tree", "print", "printedMin", false, 3, [Circle(0, 0, 2), .. Disc(0, 0, 0.35), Line(-2, 0, -1.2, 0), Line(2, 0, 1.2, 0), Line(0, -2, 0, -1.2), Line(0, 2, 0, 1.2)]),
            Symbol("Pole", "print", "printedMin", false, 7, [Circle(0, 0, 1.2), .. Disc(0, 0, 0.5)]),
            Symbol("Manhole", "world", "printed", true, 7, [Circle(0, 0, 0.3), Circle(0, 0, 0.22), Line(-0.3, 0, 0.3, 0), Line(0, -0.3, 0, 0.3)]),
            Symbol("Hydrant", "print", "printedMin", true, 1, [Circle(0, 0, 1.6), Line(-0.7, -1, -0.7, 1), Line(0.7, -1, 0.7, 1), Line(-0.7, 0, 0.7, 0)]),
            Symbol("Lamp post", "print", "printedMin", false, 2,
            [
                Circle(0, 0, 0.8),
                .. Disc(0, 0, 0.3),
                Line(1.2, 0, 2.2, 0), Line(-1.2, 0, -2.2, 0), Line(0, 1.2, 0, 2.2), Line(0, -1.2, 0, -2.2),
                Line(0.85, 0.85, 1.55, 1.55), Line(-0.85, 0.85, -1.55, 1.55), Line(0.85, -0.85, 1.55, -1.55), Line(-0.85, -0.85, -1.55, -1.55),
            ]),
            Symbol("Boundary stone", "print", "printedMin", true, 1, [Closed((0, 1.6), (-1.6, 0), (0, -1.6), (1.6, 0)), .. Disc(0, 0, 0.4)]),
        ]);

        // Line styles: one repeating segment between two hotspots, along +X (D3).
        items.AddRange(
        [
            // Print size: 1 mm crosses every centimetre, as Pythagoras' help gives it.
            LineStyle("Fence", "print", 10, 7, Line(0, 0, 10, 0), Line(4, -1, 6, 1), Line(4, 1, 6, -1)),
            LineStyle("Hedge", "print", 5, 3, Line(0, 0, 1, 0), Line(4, 0, 5, 0), Circle(2.5, 0, 1.5)),
            LineStyle("Wall", "print", 5, 7, Line(0, 0.5, 5, 0.5), Line(0, -0.5, 5, -0.5), Line(0, -0.5, 0, 0.5)),
            LineStyle("Slope", "print", 4, 7, Line(0, 0, 4, 0), Line(0, 0, 0, -3), Line(2, 0, 2, -1.5)),
            // Real size: a standard-gauge railway (1.435 m) with a sleeper every 0.6 m.
            LineStyle("Railway", "world", 0.6, 7, Line(0, 0.7175, 0.6, 0.7175), Line(0, -0.7175, 0.6, -0.7175), Line(0.3, -1.1, 0.3, 1.1)),
        ]);

        // Fill patterns: a tile with hotspots on two opposite corners (D3). 3 to 6 mm on paper.
        items.AddRange(
        [
            Pattern("Horizontal", 4, 2, 7, Line(0, 0, 4, 0)),
            Pattern("Vertical", 2, 4, 7, Line(0, 0, 0, 4)),
            Pattern("Diagonal 45", 3, 3, 7, Line(0, 0, 3, 3)),
            Pattern("Diagonal minus 45", 3, 3, 7, Line(0, 3, 3, 0)),
            Pattern("Cross", 3, 3, 7, Line(0, 0, 3, 0), Line(0, 0, 0, 3)),
            Pattern("Diagonal cross", 3, 3, 7, Line(0, 0, 3, 3), Line(0, 3, 3, 0)),
            Pattern("Brick", 6, 4, 1, Line(0, 0, 6, 0), Line(0, 2, 6, 2), Line(0, 0, 0, 2), Line(3, 2, 3, 4)),
            Pattern("Grass", 4, 4, 3, Line(1, 1, 0.5, 2), Line(1, 1, 1, 2.2), Line(1, 1, 1.5, 2), Line(3, 3, 2.5, 4), Line(3, 3, 3, 4.2), Line(3, 3, 3.5, 4)),
            Pattern("Water", 6, 3, 5, new StarterArc(1.5, 1.5, 1.5, 0, 180), new StarterArc(4.5, 1.5, 1.5, 180, 360)),
            Pattern("Concrete", 6, 6, 8, Circle(1, 1, 0.25), Circle(4.2, 2.2, 0.25), Circle(2.2, 4.4, 0.25), Closed((4, 4.5), (5, 4.5), (4.5, 5.2))),
        ]);

        return items;
    }
}

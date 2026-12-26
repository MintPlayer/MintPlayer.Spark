namespace Mercator.Pcb.Packs;

/// <summary>
/// P1's check of the packs (docs/mercator_pcb_PRD.md §5.4 L5, S11 and S13 revised): every part converts or is listed with its
/// reason, each component's references and pin-to-pad maps name symbols, pins and pads that exist, and symbol pins end on the
/// grid. A part with a number that is not finite is left out; a footprint choice whose map is wrong is left out of its
/// component; a pin off the grid is reported and kept.
/// </summary>
internal static class PackChecks
{
    /// <summary>The 50 mil grid a symbol pin's free end sits on (D17).</summary>
    public const double Grid = 1.27;

    public static void Run(IReadOnlyList<SourcedLibrary> libraries, PackReport report)
    {
        foreach (var library in libraries)
            DropUnreadable(library);

        foreach (var source in libraries.GroupBy(library => library.Library.source))
        {
            var symbols = new Dictionary<string, PackSymbol>(StringComparer.Ordinal);
            var footprints = new Dictionary<string, PackFootprint>(StringComparer.Ordinal);
            foreach (var library in source)
            {
                foreach (var symbol in library.Library.symbols)
                    symbols.TryAdd($"{library.Library.name}:{symbol.name}", symbol);
                foreach (var footprint in library.Library.footprints)
                    footprints.TryAdd($"{library.Library.name}:{footprint.name}", footprint);
            }

            foreach (var library in source)
                CheckComponents(library, symbols, footprints);
        }

        var packageProblems = CheckPackages(libraries, report);
        if (packageProblems.Count > 0)
            throw new PackBuildException("The package names do not agree (packagename.pg):" + Environment.NewLine + string.Join(Environment.NewLine, packageProblems));

        foreach (var library in libraries)
        {
            foreach (var symbol in library.Library.symbols)
            {
                foreach (var pin in symbol.pins)
                {
                    // As the pack holds it: a wire has to join this end, not the converter's (#942).
                    var rotation = Math.Round(pin.rotation, PackOutput.AngleDecimals);
                    var length = Math.Round(pin.length, 6);
                    var endX = Math.Round(pin.x, 6) + length * Math.Cos(rotation);
                    var endY = Math.Round(pin.y, 6) + length * Math.Sin(rotation);
                    if (!OnGrid(endX) || !OnGrid(endY))
                        report.OffGridPins.Add($"{library.Library.source} {library.Library.name}:{symbol.name} pin {pin.number} ends at ({endX:0.####}, {endY:0.####})");
                }
            }
        }
    }

    /// <summary>
    /// The package parser (packagename.pg, D30) over every footprint name: a name whose imperial and metric codes disagree, or a key that two
    /// families make (or a key that does not begin with its own family), is a problem. The unified catalogue merges by these keys, so a wrong one
    /// puts two different packages in one row. Returns the problems, which <see cref="Run"/> fails the build on.
    /// </summary>
    internal static List<string> CheckPackages(IReadOnlyList<SourcedLibrary> libraries, PackReport? report = null)
    {
        var problems = new List<string>();
        var families = new Dictionary<string, (string Family, string First)>(StringComparer.Ordinal);
        var keyed = 0;
        var total = 0;
        foreach (var library in libraries)
        {
            foreach (var footprint in library.Library.footprints)
            {
                total++;
                var where = $"{library.Library.source} {library.Library.name}:{footprint.name}";
                var package = PackagenameModule.parsePackage(library.Library.source, footprint.name);
                if (package.conflict)
                {
                    problems.Add($"{where}: its imperial and metric sizes are not one size");
                    continue;
                }

                if (package.key.Length == 0)
                    continue;
                keyed++;
                if (!package.key.StartsWith(package.family + ":", StringComparison.Ordinal))
                    problems.Add($"{where}: the key {package.key} does not begin with its family {package.family}");
                if (families.TryGetValue(package.key, out var known))
                {
                    if (known.Family != package.family)
                        problems.Add($"{where}: the key {package.key} is made by the family {package.family} here and {known.Family} by {known.First}");
                }
                else
                {
                    families[package.key] = (package.family, where);
                }
            }
        }

        report?.Packages.Add(new PackageCoverage(total, keyed, families.Count));
        return problems;
    }

    /// <summary>How close a wire must come to a pin's end to join it, in mm: the netlist's tolerance (schematic.pg).</summary>
    private const double Joins = 1e-6;

    private static bool OnGrid(double value) => Math.Abs(value - Math.Round(value / Grid) * Grid) <= Joins;

    private static void CheckComponents(SourcedLibrary library, Dictionary<string, PackSymbol> symbols, Dictionary<string, PackFootprint> footprints)
    {
        var kept = new List<PackComponent>();
        foreach (var component in library.Library.components)
        {
            var gates = new Dictionary<string, PackSymbol>(StringComparer.Ordinal);
            string? missing = component.gates.Count == 0 ? "it has no gates" : null;
            foreach (var gate in component.gates)
            {
                if (symbols.TryGetValue(gate.symbol, out var symbol))
                {
                    gates[gate.name] = symbol;
                    continue;
                }

                missing = $"gate {gate.name}'s symbol {gate.symbol} is not in the pack";
                break;
            }

            if (missing is not null)
            {
                Skip(library, component.name, missing);
                continue;
            }

            var choices = new List<PackFootprintChoice>();
            foreach (var choice in component.footprints)
            {
                var why = CheckChoice(choice, gates, footprints);
                if (why is null)
                    choices.Add(choice);
                else
                    Skip(library, component.name, $"footprint {choice.footprint} left out: {why}");
            }

            component.footprints = choices;
            kept.Add(component);
        }

        library.Library.components = kept;
    }

    private static string? CheckChoice(PackFootprintChoice choice, Dictionary<string, PackSymbol> gates, Dictionary<string, PackFootprint> footprints)
    {
        if (!footprints.TryGetValue(choice.footprint, out var footprint))
            return "the footprint is not in the pack";
        var pads = footprint.pads.Select(pad => pad.number).ToHashSet(StringComparer.Ordinal);
        foreach (var map in choice.pinPads)
        {
            if (!gates.TryGetValue(map.gate, out var symbol))
                return $"its map names gate {map.gate}, which the component lacks";
            if (!symbol.pins.Exists(pin => pin.number == map.pin))
                return $"its map names pin {map.pin} of gate {map.gate}, which the symbol lacks";
            var lost = map.pads.Where(pad => !pads.Contains(pad)).ToList();
            if (lost.Count > 0)
                return $"pin {map.gate}.{map.pin} lands on pad {string.Join(", ", lost)}, which the footprint lacks";
        }

        return null;
    }

    /// <summary>Leaves out every symbol and footprint with a number that is not finite: a reader's fault, listed rather than shipped.</summary>
    private static void DropUnreadable(SourcedLibrary library)
    {
        library.Library.symbols = library.Library.symbols.Where(symbol =>
        {
            var finite = symbol.shapes.TrueForAll(Finite) && symbol.pins.TrueForAll(pin => AllFinite(pin.x, pin.y, pin.rotation, pin.length));
            if (!finite)
                Skip(library, symbol.name, "a coordinate is not a number", "symbol");
            return finite;
        }).ToList();
        library.Library.footprints = library.Library.footprints.Where(footprint =>
        {
            var finite = footprint.shapes.TrueForAll(Finite) && footprint.pads.TrueForAll(Finite)
                && AllFinite(footprint.maskExpansion, footprint.pasteExpansion);
            if (!finite)
                Skip(library, footprint.name, "a coordinate is not a number", "footprint");
            return finite;
        }).ToList();
    }

    private static bool Finite(PackShape shape)
        => shape.points.TrueForAll(double.IsFinite)
            && AllFinite(shape.radius, shape.startAngle, shape.endAngle, shape.width, shape.height, shape.rotation);

    private static bool Finite(PackPad pad)
        => pad.outline.TrueForAll(double.IsFinite)
            && AllFinite(pad.x, pad.y, pad.rotation, pad.sizeX, pad.sizeY, pad.cornerRatio, pad.drill, pad.slotLength, pad.maskExpansion, pad.pasteExpansion)
            && pad.layerShapes.TrueForAll(shape => AllFinite(shape.sizeX, shape.sizeY));

    private static bool AllFinite(params ReadOnlySpan<double> values)
    {
        foreach (var value in values)
        {
            if (!double.IsFinite(value))
                return false;
        }

        return true;
    }

    private static void Skip(SourcedLibrary library, string name, string reason, string kind = "component")
        => library.Conversion.skipped.Add(new PackSkip { library = library.Library.name, name = name, kind = kind, reason = reason });
}

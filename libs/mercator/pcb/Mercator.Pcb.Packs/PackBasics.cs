using System.Text.Json;

namespace Mercator.Pcb.Packs;

/// <summary>One of the Basics as <c>basics.json</c> lists it: a KiCad component with a footprint, for surface mounting, for through holes, or for both.</summary>
internal sealed record BasicPart(string Id, string Group, BasicChoice? Smd = null, BasicChoice? Tht = null);

/// <summary>A component and its footprint, both <c>library:name</c>. Without a footprint it is the component's own first one.</summary>
internal sealed record BasicChoice(string Component, string? Footprint = null);

/// <summary>A Basic in the packs: each choice with its component, which has the one footprint and a pad for every pin.</summary>
internal sealed record PackedBasic(string Id, string Group, PackedBasicChoice? Smd, PackedBasicChoice? Tht);

/// <summary>A choice's component, with the library it is from and its version there (<see cref="PackHash"/> of the component as the index has it).</summary>
internal sealed record PackedBasicChoice(string Library, string Hash, PackComponent Component);

/// <summary>A symbol or a footprint the Basics use, by its library with that library's licence, and its version there.</summary>
internal sealed record PackedBasicPart<T>(string Library, string Licence, string Hash, T Part);

/// <summary><c>basics.json.gz</c>: the list, with everything it names, so the panel reads one small file instead of the index and a dozen libraries.</summary>
internal sealed record PackedBasics(
    IReadOnlyList<PackedBasic> Parts,
    IReadOnlyList<PackedBasicPart<PackSymbol>> Symbols,
    IReadOnlyList<PackedBasicPart<PackFootprint>> Footprints);

/// <summary>
/// The parts panel's Basics (docs/mercator_command_ui_PRD.md D44, D54): the some thirty parts a design usually starts with, chosen by hand among
/// KiCad's. The build fails when one is not in the packs or has a pin without a pad, so a new pin of the libraries never ships a Basic that
/// cannot be placed.
/// </summary>
internal static class PackBasics
{
    private static readonly JsonSerializerOptions ListJson = new(JsonSerializerDefaults.Web);

    /// <summary>The list, which is built into the tool.</summary>
    public static IReadOnlyList<BasicPart> List()
    {
        using var stream = typeof(PackBasics).Assembly.GetManifestResourceStream("basics.json")
            ?? throw new PackBuildException("basics.json is not built into the pack builder.");
        return JsonSerializer.Deserialize<List<BasicPart>>(stream, ListJson) ?? [];
    }

    /// <summary>The Basics with what they name, out of KiCad's libraries. Throws with every problem at once.</summary>
    public static PackedBasics Pack(IReadOnlyList<BasicPart> list, IReadOnlyList<SourcedLibrary> libraries)
    {
        var kicad = libraries.Where(library => library.Library.source == KicadPacks.Source).Select(library => library.Library).ToList();
        var symbols = new SortedDictionary<string, PackedBasicPart<PackSymbol>>(StringComparer.Ordinal);
        var footprints = new SortedDictionary<string, PackedBasicPart<PackFootprint>>(StringComparer.Ordinal);
        var problems = new List<string>();

        PackedBasicChoice? Resolve(BasicPart basic, BasicChoice? choice)
        {
            if (choice is null)
                return null;
            string Problem(string text) => $"{basic.Id}: {text}";
            var (library, name) = Split(choice.Component);
            var component = kicad.Where(candidate => candidate.name == library).SelectMany(candidate => candidate.components).FirstOrDefault(candidate => candidate.name == name);
            if (component is null)
            {
                problems.Add(Problem($"the component {choice.Component} is not in the packs"));
                return null;
            }

            var pins = new List<(string Gate, string Pin)>();
            foreach (var gate in component.gates)
            {
                var (symbolLibrary, symbolName) = Split(gate.symbol);
                var (licence, symbol) = kicad.Where(candidate => candidate.name == symbolLibrary).SelectMany(candidate => candidate.symbols, (from, part) => (from.licence, part)).First(found => found.part.name == symbolName);
                symbols.TryAdd(gate.symbol, new(symbolLibrary, licence, PackHash.Of(symbol), symbol));
                pins.AddRange(symbol.pins.Select(pin => pin.number).Where(number => number.Length > 0).Distinct(StringComparer.Ordinal).Select(number => (gate.name, number)));
            }

            var wanted = choice.Footprint ?? component.footprints.FirstOrDefault()?.footprint;
            if (wanted is null)
            {
                problems.Add(Problem($"{choice.Component} names no footprint, so the list must"));
                return null;
            }

            var (footprintLibrary, footprintName) = Split(wanted);
            var (footprintLicence, footprint) = kicad.Where(candidate => candidate.name == footprintLibrary).SelectMany(candidate => candidate.footprints, (from, part) => (from.licence, part)).FirstOrDefault(found => found.part.name == footprintName);
            if (footprint is null)
            {
                problems.Add(Problem($"the footprint {wanted} is not in the packs"));
                return null;
            }

            // The component's own map for that footprint, or each pin on the pad of its number, as KiCad's reader maps them.
            var own = component.footprints.FirstOrDefault(candidate => candidate.footprint == wanted);
            var map = own?.pinPads ?? pins.Select(pin => new PackPinPads { gate = pin.Gate, pin = pin.Pin, pads = [pin.Pin] }).ToList();
            var pads = footprint.pads.Select(pad => pad.number).ToHashSet(StringComparer.Ordinal);
            var lost = pins.Where(pin => !map.Exists(row => row.gate == pin.Gate && row.pin == pin.Pin && row.pads.Count > 0 && row.pads.TrueForAll(pads.Contains))).Select(pin => pin.Pin).ToList();
            if (lost.Count > 0)
            {
                problems.Add(Problem($"{wanted} has no pad for pin {string.Join(", ", lost)} of {choice.Component}"));
                return null;
            }

            footprints.TryAdd(wanted, new(footprintLibrary, footprintLicence, PackHash.Of(footprint), footprint));
            return new(library, PackHash.Of(component), new PackComponent
            {
                name = component.name,
                prefix = component.prefix,
                description = component.description,
                keywords = component.keywords,
                datasheet = component.datasheet,
                fpFilters = component.fpFilters,
                gates = component.gates,
                footprints = [new PackFootprintChoice { footprint = wanted, pinPads = map, device = own?.device ?? "" }],
                parameters = component.parameters,
            });
        }

        var parts = new List<PackedBasic>();
        foreach (var basic in list)
        {
            if (parts.Exists(part => part.Id == basic.Id))
                problems.Add($"{basic.Id}: listed twice");
            if (basic.Smd is null && basic.Tht is null)
                problems.Add($"{basic.Id}: neither for surface mounting nor for through holes");
            parts.Add(new(basic.Id, basic.Group, Resolve(basic, basic.Smd), Resolve(basic, basic.Tht)));
        }

        if (problems.Count > 0)
            throw new PackBuildException("The parts panel's Basics (basics.json) do not agree with the packs:" + Environment.NewLine + string.Join(Environment.NewLine, problems));
        return new(parts, [.. symbols.Values], [.. footprints.Values]);
    }

    /// <summary><c>library:name</c>, split at the first colon.</summary>
    private static (string Library, string Name) Split(string reference)
    {
        var colon = reference.IndexOf(':', StringComparison.Ordinal);
        return colon < 0 ? ("", reference) : (reference[..colon], reference[(colon + 1)..]);
    }
}

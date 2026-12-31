using System.Text.Json;
using MintPlayer.Circuits.Spice;

namespace MintPlayer.Circuits.Tests;

/// <summary>
/// The reader and the engine beside theory and ngspice, on the fixtures of libs/circuits/fixtures that the TypeScript tests read too.
/// record.mjs there says where each answer comes from.
/// </summary>
public class SpiceTests
{
    public sealed record Case(string Name, string From, string Netlist, JsonElement[][]? Rest, double? Until, double? Step, JsonElement[][]? At,
        JsonElement[][]? Cross, JsonElement[][]? Ac, double Within, double Late);
    public sealed record Texts(JsonElement[][] Values, JsonElement[][] Numbers, JsonElement[][] Formulas, JsonElement[][] Offers, JsonElement[][] Refused);

    private static readonly Case[] Circuits = Course.Fixture<Case[]>("circuits.json");
    private static readonly Texts All = Course.Fixture<Texts>("texts.json");

    public static TheoryData<string> CircuitNames => [.. Circuits.Select(c => c.Name)];

    [Theory]
    [MemberData(nameof(CircuitNames))]
    public void A_circuit_gives_the_recorded_answers(string name)
    {
        var c = Circuits.Single(x => x.Name == name);
        if (c.Rest is not null)
        {
            var (circuit, engine) = Course.CircuitOf(c.Netlist);
            engine.operatingPoint().Should().BeTrue();
            foreach (var r in c.Rest) Near(circuit.voltage(Text(r[0])), r[1].GetDouble(), c.Within, Text(r[0]));
        }
        if (c is { Until: { } until, Step: { } step })
        {
            var course = new Course(c.Netlist, until, step);
            foreach (var a in c.At ?? []) Near(course.At(Text(a[1]), a[0].GetDouble()), a[2].GetDouble(), c.Within, $"{a[1]} at {a[0]}");
            foreach (var x in c.Cross ?? [])
                Near(course.Crossing(Text(x[0]), x[1].GetDouble(), x[2].GetDouble(), x[3].GetBoolean()), x[4].GetDouble(), c.Late, $"{x[0]} through {x[1]}");
        }
        if (c.Ac is not null)
        {
            var (circuit, engine) = Course.CircuitOf(c.Netlist);
            engine.operatingPoint().Should().BeTrue();
            var sweep = new SmallSignal(engine);
            foreach (var a in c.Ac)
            {
                sweep.at(a[0].GetDouble()).Should().BeTrue();
                var node = circuit.node(Text(a[1]));
                Near(sweep.size(node, 0), a[2].GetDouble(), c.Within * a[2].GetDouble(), $"{a[1]} at {a[0]} Hz");
                Near(sweep.phase(node, 0), a[3].GetDouble(), 0.3, $"the phase of {a[1]} at {a[0]} Hz");
            }
        }
    }

    [Fact]
    public void Values_are_read_as_they_stand_on_a_schematic()
    {
        foreach (var row in All.Values)
        {
            var got = ValuesModule.partValue(Text(row[0]));
            if (row[1].ValueKind == JsonValueKind.Null)
            {
                (got is null).Should().BeTrue($"\"{row[0]}\" is no value");
                continue;
            }
            (got is not null).Should().BeTrue($"\"{row[0]}\" is a value");
            Near(got!.value / row[1].GetDouble(), 1, 1e-9, Text(row[0]));
            got.unit.Should().Be(Text(row[2]), Text(row[0]));
            got.rest.Should().Be(Text(row[3]), Text(row[0]));
        }
    }

    [Fact]
    public void Numbers_are_read_as_SPICE_does()
    {
        foreach (var row in All.Numbers)
        {
            var got = ValuesModule.spiceNumber(Text(row[0]));
            if (row[1].ValueKind == JsonValueKind.Null) got.HasValue.Should().BeFalse($"\"{row[0]}\" is no number");
            else Near((got ?? double.NaN) / row[1].GetDouble(), 1, 1e-9, Text(row[0]));
        }
    }

    [Fact]
    public void Formulas_are_worked_out()
    {
        foreach (var row in All.Formulas)
        {
            var (circuit, engine) = Course.CircuitOf($"{Text(row[2])}\nv1 b 0 2\nr1 b 0 1k\ne1 a 0 value={{{Text(row[0])}}}\nr2 a 0 1k");
            engine.operatingPoint();
            Near(circuit.voltage("a"), row[1].GetDouble(), 1e-6, Text(row[0]));
        }
    }

    [Fact]
    public void What_cannot_be_read_is_named()
    {
        foreach (var row in All.Refused)
        {
            var circuit = new Circuit(Library.read(Text(row[1])));
            circuit.elements(Text(row[2]));
            circuit.finish();
            circuit.problems.Any(p => p.kind == Enum.Parse<Trouble>(Text(row[3])) && p.subject == Text(row[4])).Should()
                .BeTrue($"{row[0]} is named, beside {string.Join("; ", circuit.problems.Select(p => $"{p.kind} {p.subject}"))}");
        }
    }

    [Fact]
    public void What_a_text_has_for_a_part_is_offered_and_tried()
    {
        foreach (var row in All.Offers)
        {
            var library = Library.read(Text(row[0]));
            var said = library.offers.Select(offer =>
                $"{offer.name} {offer.kind} {string.Join(' ', offer.nodes)}: {string.Join(", ", OffersModule.problemsOf(library, offer).Select(p => $"{p.kind} {p.subject}"))}");
            string.Join('|', said).Should().Be(string.Join('|', row[1].EnumerateArray().Select(e => e.GetString())));
        }
    }

    [Fact]
    public void Two_texts_with_the_same_names_give_each_part_its_own_model()
    {
        static Library Load(string ohm) => Library.read($".param size={ohm}\n.subckt load a b\nx1 a b inner\n.ends\n.subckt inner a b\nr1 a b {{size}}\n.ends");
        var (first, second) = (Load("1k"), Load("3k"));
        var circuit = new Circuit(new Library());
        circuit.elements("v1 top 0 4");
        var (top, middle) = (circuit.node("top"), circuit.node("middle"));
        OffersModule.placeOffer(circuit, "U1", first, first.offers[0], [top, middle]);
        OffersModule.placeOffer(circuit, "U2", second, second.offers[0], [middle, 0]);
        circuit.finish().operatingPoint().Should().BeTrue();
        circuit.problems.Should().BeEmpty();
        Near(circuit.voltage("middle"), 3, 1e-6, "middle");
    }

    [Fact]
    public void Texts_that_grow_without_end_stop_at_a_limit()
    {
        var functions = string.Join('\n', Enumerable.Range(0, 40).Select(i => $".func f{i + 1}(x) {{f{i}(x)+f{i}(x)}}"));
        var subs = string.Join('\n', Enumerable.Range(0, 35).Select(i => $".subckt s{i + 1} a\nx1 a s{i}\nx2 a s{i}\n.ends"));
        (string Library, string Netlist)[] texts =
        [
            ("", $"e1 a 0 value={{{new string('(', 100_000)}1{new string(')', 100_000)}}}"),
            ($".func f0(x) {{x}}\n{functions}", "e1 a 0 value={f40(v(b))}"),
            ($".subckt s0 a\nr1 a 0 1\n.ends\n{subs}", "x1 a s35"),
        ];
        foreach (var (library, netlist) in texts)
        {
            var circuit = new Circuit(Library.read(library));
            circuit.elements(netlist);
            circuit.problems.Any(p => p.kind == Trouble.TooLarge).Should().BeTrue();
        }
    }

    private static string Text(JsonElement e) => e.GetString()!;
    internal static void Near(double got, double wanted, double within, string what) =>
        (Math.Abs(got - wanted) <= within).Should().BeTrue($"{what} is {got}, wanted {wanted}");
}

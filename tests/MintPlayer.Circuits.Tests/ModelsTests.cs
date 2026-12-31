using System.Text.Json;
using MintPlayer.Circuits.Models;

namespace MintPlayer.Circuits.Tests;

/// <summary>Our models beside the figures of their datasheets, and the generic ones beside theory. The fixture says which figures a model was made from.</summary>
public class ModelsTests
{
    public sealed record Figure(string Part, string What, bool Held, string Netlist, JsonElement[]? Rest, double? Until, double? Step, JsonElement[]? Cross, JsonElement[]? End);

    private static readonly Figure[] Figures = Course.Fixture<Figure[]>("parts.json");

    public static TheoryData<string> Names => [.. Figures.Select(f => f.Part).Distinct()];

    [Theory]
    [MemberData(nameof(Names))]
    public void A_part_gives_the_figures_of_its_datasheet(string name)
    {
        var model = CatalogModule.find(name)!.sheet.text("t");
        foreach (var f in Figures.Where(f => f.Part == name))
        {
            var text = model + f.Netlist;
            if (f.Rest is { } rest)
            {
                var (circuit, engine) = Course.CircuitOf(text);
                engine.start();
                Inside(circuit.voltage(rest[0].GetString()!), rest[1], rest[2], f.What);
            }
            if (f is { Until: { } until, Step: { } step })
            {
                var course = new Course(text, until, step);
                if (f.Cross is { } x) Inside(course.Crossing(x[0].GetString()!, x[1].GetDouble(), x[2].GetDouble(), x[3].GetBoolean()), x[4], x[5], f.What);
                if (f.End is { } end) Inside(course.Highest(end[0].GetString()!, until * 0.9), end[1], end[2], f.What);
            }
        }
    }

    [Fact]
    public void Every_part_has_a_figure_and_says_where_it_comes_from()
    {
        foreach (var part in CatalogModule.parts())
        {
            Figures.Any(f => f.Part == part.name).Should().BeTrue($"{part.name} has a figure");
            part.link.StartsWith("https://", StringComparison.Ordinal).Should().Be(!part.name.StartsWith("generic", StringComparison.Ordinal), part.name);
            (part.maker == "").Should().Be(part.link == "", part.name);
        }
    }

    private static void Inside(double got, JsonElement low, JsonElement high, string what) =>
        (got >= low.GetDouble() && got <= high.GetDouble()).Should().BeTrue($"{what} is {got}, wanted {low} to {high}");
}

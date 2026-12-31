using MintPlayer.Circuits.Models;

namespace MintPlayer.Circuits.Tests;

/// <summary>The logic parts. libs/circuits/models/src/digital.test.ts does the same in TypeScript.</summary>
public class DigitalTests
{
    [Theory]
    [InlineData("SN74HC00N", "74HC00")]
    [InlineData("CD74HCT14", "74HCT14")]
    [InlineData("7404", "74LS04")]
    [InlineData("SN74LS74AN", "74LS74")]
    [InlineData("HEF4011BP", "CD4011")]
    [InlineData("MC14011BCP", "CD4011")]
    [InlineData("74HC4040", "")]
    [InlineData("1N4001", "")]
    public void A_part_is_known_by_the_names_makers_give_it(string name, string model) => DigitalModule.logicName(name).Should().Be(model);

    [Fact]
    public void A_numbered_part_has_a_pin_number_for_every_node()
    {
        foreach (var name in DigitalModule.logicPartNames())
        {
            var part = DigitalModule.logicPart(name)!;
            part.name.Should().Be(name);
            foreach (var unit in part.units)
                unit.Split(' ').Length.Should().Be(DigitalModule.logicNodes(part.kind, part.activeLow).Count, name);
        }
    }

    [Fact]
    public void A_counter_output_is_high_at_its_count()
    {
        Signal clock = new(), clear = new(), hold = new();
        var third = new Gate(GateKind.OneOf, [clock, clear, hold], new Signal(), 1e-9) { modulo = 10, tap = 2 };
        var seen = new List<bool>();
        for (var i = 0; i < 3; i++)
        {
            clock.high = false;
            third.value();
            clock.high = true;
            seen.Add(third.value());
        }

        seen.Should().Equal(false, true, false);
    }
}

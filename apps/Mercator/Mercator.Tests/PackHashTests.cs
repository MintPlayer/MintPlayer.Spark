using Mercator.Pcb;
using Mercator.Pcb.Packs;
using Mercator.Services;

namespace Mercator.Tests;

/// <summary>
/// A part's version (#903, D28): the pack build's hash of the converted part. A copy records it, so it must not move without the
/// part moving, and must move when the conversion does.
/// </summary>
public class PackHashTests
{
    private static PackSymbol Symbol(double x = 1.27) => new()
    {
        name = "R",
        description = "Resistor, with an accent: é",
        keywords = "resistor",
        pins = [new PackPin { name = "1", x = x }],
    };

    [Fact]
    public void The_same_part_has_the_same_hash_and_a_hash_is_one_the_server_accepts()
    {
        var hash = PackHash.Of(Symbol());
        PackHash.Of(Symbol()).Should().Be(hash);
        PcbKinds.TryVersion(hash).Should().BeTrue();
        hash.Length.Should().Be(PackHash.Digits);
        // A converter's float noise below the sixth decimal is no change (the pack rounds it away).
        PackHash.Of(Symbol(1.27 + 1e-9)).Should().Be(hash);
    }

    [Fact]
    public void A_change_of_the_converted_part_changes_its_hash()
    {
        var hash = PackHash.Of(Symbol());
        PackHash.Of(Symbol(2.54)).Should().NotBe(hash);
        var renamed = Symbol();
        renamed.description = "Resistor";
        PackHash.Of(renamed).Should().NotBe(hash);
    }

    [Fact]
    public void A_components_hash_covers_its_own_data_and_not_its_parts()
    {
        var component = new PackComponent { name = "R", prefix = "R", gates = [new PackGate { name = "", symbol = "Device:R" }] };
        var same = new PackComponent { name = "R", prefix = "R", gates = [new PackGate { name = "", symbol = "Device:R" }] };
        PackHash.Of(component).Should().Be(PackHash.Of(same));
        // A symbol it names changing is the symbol's own version; the component's stays.
        PackHash.Of(Symbol(9)).Should().NotBe(PackHash.Of(Symbol()));
        same.datasheet = "https://example.invalid/r.pdf";
        PackHash.Of(same).Should().NotBe(PackHash.Of(component));
    }
}

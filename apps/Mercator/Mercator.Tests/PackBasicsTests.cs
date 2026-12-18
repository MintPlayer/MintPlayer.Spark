using System.Text.Json;
using Mercator.Pcb;
using Mercator.Pcb.Packs;

namespace Mercator.Tests;

/// <summary>
/// The parts panel's Basics as the pack build packs them (docs/mercator_command_ui_PRD.md D54): each a component with one footprint that has a
/// pad for every pin, stamped with the versions the index has, and a build that fails when the list and the libraries no longer agree.
/// </summary>
public sealed class PackBasicsTests
{
    private static SourcedLibrary Library()
    {
        var library = new PackLibrary { source = KicadPacks.Source, name = "Device", licence = "CC-BY-SA-4.0" };
        var symbol = new PackSymbol { name = "R" };
        symbol.pins.Add(new PackPin { number = "1" });
        symbol.pins.Add(new PackPin { number = "2" });
        library.symbols.Add(symbol);
        library.footprints.Add(Footprint("R_0805", "1", "2"));
        library.footprints.Add(Footprint("R_OnePad", "1"));
        var component = new PackComponent { name = "R", prefix = "R" };
        component.gates.Add(new PackGate { name = "A", symbol = "Device:R" });
        library.components.Add(component);
        return new SourcedLibrary(new PackConversion { library = library }, "");
    }

    private static PackFootprint Footprint(string name, params string[] pads)
    {
        var footprint = new PackFootprint { name = name };
        foreach (var number in pads)
            footprint.pads.Add(new PackPad { number = number });
        return footprint;
    }

    [Fact]
    public void A_component_that_names_no_footprint_gets_the_listed_one_with_each_pin_on_the_pad_of_its_number()
    {
        var library = Library();
        var basics = PackBasics.Pack([new("resistor", "passive", Smd: new("Device:R", "Device:R_0805"))], [library]);

        var choice = basics.Parts.Should().ContainSingle().Which.Smd!;
        choice.Component.footprints.Should().ContainSingle().Which.footprint.Should().Be("Device:R_0805");
        choice.Component.footprints[0].pinPads.Select(map => (map.gate, map.pin, string.Join(",", map.pads))).Should().Equal([("A", "1", "1"), ("A", "2", "2")]);
        basics.Parts[0].Tht.Should().BeNull();

        // What a copy records as its version is the library's own, or every placed part would say at once that a newer one is there.
        choice.Hash.Should().Be(PackHash.Of(library.Library.components[0]));
        var footprint = basics.Footprints.Should().ContainSingle().Which;
        footprint.Hash.Should().Be(PackHash.Of(library.Library.footprints[0]));
        footprint.Licence.Should().Be("CC-BY-SA-4.0");
        basics.Symbols.Should().ContainSingle().Which.Part.name.Should().Be("R");
    }

    [Fact]
    public void A_list_the_libraries_do_not_agree_with_fails_the_build_with_every_problem()
    {
        var pack = () => PackBasics.Pack(
            [
                new("gone", "passive", Smd: new("Device:Gone")),
                new("bare", "passive", Smd: new("Device:R")),
                new("pad", "passive", Smd: new("Device:R", "Device:R_OnePad")),
                new("none", "passive"),
            ],
            [Library()]);

        var message = pack.Should().Throw<PackBuildException>().Which.Message;
        message.Should().Contain("Device:Gone is not in the packs");
        message.Should().Contain("bare: Device:R names no footprint");
        message.Should().Contain("no pad for pin 2");
        message.Should().Contain("none: neither");
    }

    [Fact]
    public void The_models_of_the_Basics_are_fetched_at_the_first_boot()
    {
        var library = Library();
        library.Library.footprints[0].model = new PackModel { sha256 = "a" };
        var basics = PackBasics.Pack([new("resistor", "passive", Smd: new("Device:R", "Device:R_0805"))], [library]);
        var manifest = new ModelManifest { Models = [new("a", KicadPacks.Source, "", "a.step", 0, Eager: false), new("b", KicadPacks.Source, "", "b.step", 0, Eager: false)] };

        PackModels.FetchFirst(manifest, basics);

        manifest.Models.Select(model => (model.Id, model.Eager)).Should().Equal([("a", true), ("b", false)]);
    }

    [Fact]
    public void The_list_itself_names_each_part_once_and_by_one_way_at_least()
    {
        var list = PackBasics.List();
        list.Select(basic => basic.Id).Should().OnlyHaveUniqueItems();
        list.Where(basic => basic.Smd is null && basic.Tht is null).Should().BeEmpty();
    }

    [Fact]
    public void Each_part_of_the_list_has_a_name_synonyms_and_a_name_for_its_group_in_the_three_languages()
    {
        var root = AppContext.BaseDirectory;
        while (!File.Exists(Path.Combine(root, "apps", "Mercator", "Mercator", "App_Data", "translations.json")))
            root = Path.GetDirectoryName(root)!;
        using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "apps", "Mercator", "Mercator", "App_Data", "translations.json")));
        var texts = json.RootElement.GetProperty("app");

        // The keys as the page makes them (basics.ts).
        static string Capital(string id) => char.ToUpperInvariant(id[0]) + id[1..];
        var list = PackBasics.List();
        var keys = list.SelectMany(basic => new[] { $"pcbBasic{Capital(basic.Id)}", $"pcbBasic{Capital(basic.Id)}Words", $"pcbBasicGroup{Capital(basic.Group)}" }).Distinct();

        list.Count.Should().BeGreaterThan(25);
        keys.Where(key => new[] { "en", "fr", "nl" }.Any(language =>
            !texts.TryGetProperty(key, out var text) || !text.TryGetProperty(language, out var value) || string.IsNullOrWhiteSpace(value.GetString()))).Should().BeEmpty();
    }
}

using MintPlayer.Circuits.Models;

namespace MintPlayer.Circuits.Tests;

/// <summary>What the rule says of a part. The fixture is the one the TypeScript tests read.</summary>
public class ProposalTests
{
    public sealed record Case(string Name, string Prefix, string Description, string[][] Pins, string Want);

    private static readonly Case[] Cases = Course.Fixture<Case[]>("proposals.json");

    public static TheoryData<string> Names => [.. Cases.Select(c => c.Name)];

    [Theory]
    [MemberData(nameof(Names))]
    public void A_part_gets_the_model_its_pins_and_text_tell(string name)
    {
        var c = Cases.Single(c => c.Name == name);
        var pins = c.Pins.Select(p => new PartPin(p[0], p[1], p[2], p[3] switch
        {
            "output" => PinKind.Output,
            "open" => PinKind.OpenOutput,
            "none" => PinKind.Unconnected,
            _ => PinKind.Other,
        }));
        Said(ProposalModule.propose(c.Name, c.Prefix, c.Description, [.. pins])).Should().Be(c.Want);
    }

    private static string Said(Proposal p)
    {
        var units = p.nodes.GroupBy(n => n.unit).Select(unit => string.Join(' ', unit.Select(n => $"{n.node}={n.number}")));
        var settings = p.settings.Select(s => FormattableString.Invariant($"{s.name}={s.value}"));
        var head = string.Join(' ', new[] { p.kind.ToString(), p.part }.Concat(settings).Where(word => word != ""));
        return head + (p.nodes.Count == 0 ? "" : $": {string.Join(" | ", units)}") + (p.idle.Count == 0 ? "" : $" idle {string.Join(' ', p.idle.Select(i => i.number))}");
    }
}

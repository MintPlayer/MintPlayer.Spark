using System.Text.Json;
using System.Text.Json.Serialization;

namespace Mercator.Services;

/// <summary>
/// The simulation model of a library component (docs/mercator_simulation_PRD.md D16, D20), as the app's own window writes it. The server reads
/// it only to check it: a text that is not exactly this is refused, so what another window opens later is what a window wrote. The SPICE text
/// in it is data. Nothing here runs or resolves it (D26).
/// </summary>
public static class PcbSimulationText
{
    /// <summary>A maker's model of a whole chip is some tens of kilobytes.</summary>
    public const int MaxModelText = 200_000;
    private const int MaxText = 400_000;
    private const int MaxName = 200;
    private const int MaxSettings = 20;
    private const int MaxPins = 5_000;

    // PcbModelKind of the design: unknown, not simulated, resistor, capacitor, inductor, battery, switch, one of our models, a SPICE text.
    private const int PartKind = 7;
    private const int TextKind = 8;

    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        NumberHandling = JsonNumberHandling.Strict,
        MaxDepth = 8,
    };

    private sealed record Setting(string Name, string Value);
    private sealed record Pin(int Unit, string Node, string Gate, string Number);
    private sealed record Model(string Name, string Entry, string Text);
    private sealed record Simulation(int Kind, string Part, Setting[] Settings, Pin[] Pins, Model? Text);

    /// <summary>Whether <paramref name="value"/> is a simulation model within the limits.</summary>
    public static bool IsValid(string value)
    {
        if (value.Length > MaxText) return false;
        Simulation? read;
        try
        {
            read = JsonSerializer.Deserialize<Simulation>(value, Options);
        }
        catch (JsonException)
        {
            return false;
        }
        return read is { Kind: >= 0 and <= TextKind, Settings.Length: <= MaxSettings, Pins.Length: <= MaxPins }
            && Short(read.Part) && (read.Kind == PartKind) == (read.Part.Length > 0)
            && read.Settings.All(s => s is not null && Short(s.Name) && Short(s.Value))
            && read.Pins.All(p => p is { Unit: >= 0 and < 100 } && Short(p.Node) && Short(p.Gate) && Short(p.Number))
            && (read.Kind == TextKind) == (read.Text is not null)
            && (read.Text is null || (Short(read.Text.Name) && Short(read.Text.Entry) && read.Text.Entry.Length > 0 && read.Text.Text is { Length: > 0 and <= MaxModelText }));
    }

    // A member the JSON lacks is null, whatever its type says.
    private static bool Short(string? value) => value is { Length: <= MaxName };
}

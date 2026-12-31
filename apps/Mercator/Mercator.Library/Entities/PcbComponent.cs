using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// A part of a user's PCB library (docs/mercator_pcb_PRD.md D6): what the schematic shows of it (its gates, each a symbol),
/// what the board shows of it (its footprints), which pin lands on which pad, and its parameters. Placing it copies it into
/// the design (D5), so a change here never moves a finished board.
/// </summary>
/// <remarks>
/// The owner is <see cref="IAuditCreated.CreatedBy"/>, which History stamps, as for a drawing: only the owner sees and
/// changes a component. The built-in parts are static packs, not documents (D6 as S12 revised it). The form that edits it
/// is P1's (D6: the pin-to-pad table with both previews).
/// </remarks>
public partial class PcbComponent : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>The letters a designator starts with: R for a resistor, C for a capacitor, U for a chip.</summary>
    public string Prefix { get; set; } = "U";

    public string? Description { get; set; }

    /// <summary>The name your lists group it under.</summary>
    // D6: a text, as a style item's group is, and no document of its own.
    public string? Library { get; set; }

    /// <summary>The units a schematic places apart, such as the four gates of a quad op-amp. Most parts have one.</summary>
    public List<PcbComponentGate> Gates { get; set; } = [];

    /// <summary>The packages it comes in, each a footprint of yours. The first is the one a placed part starts with.</summary>
    // D19: one is the default. It is the first (§5.4 L7), reordered by dragging, so no flag can disagree with the order.
    [Sortable]
    public List<PcbComponentFootprint> Footprints { get; set; } = [];

    /// <summary>Which pin of which gate lands on which pad, per package.</summary>
    // Edited in the "Pins and pads" panel beside the previews (§5.4 L7); the model shows it on no form (showedOn None).
    public List<PcbComponentPinPad> PinPads { get; set; } = [];

    /// <summary>The value, the manufacturer's part number and whatever else a bill of materials lists.</summary>
    public List<PcbComponentParameter> Parameters { get; set; } = [];

    /// <summary>A link to the manufacturer's datasheet.</summary>
    // D19: a link, never an uploaded file.
    public string? Datasheet { get; set; }

    /// <summary>Where the part comes from: Mercator, LibrePCB, KiCad, or you.</summary>
    // D8: mercator, librepcb, kicad or own. The importer or the wizard sets it, and every copy and edit keeps it, so a part
    // shared later (#849) keeps its licence. Read-only in the form.
    public string? Source { get; set; }

    /// <summary>The licence the part comes under, such as CC0-1.0 or CC-BY-SA-4.0. Your own parts have none.</summary>
    // D8: an SPDX id, set with Source and read-only like it.
    public string? Licence { get; set; }

    /// <summary>The built-in part this is a copy of, such as kicad/Device:R. Your own parts have none.</summary>
    // D8, §5.4 L8: the copy names it, the before-save hook looks it up in the server's index of the packs and sets Source and
    // Licence from it, and it never changes after the create. Not on the form: the copy writes it.
    public string? Upstream { get; set; }

    /// <summary>The version of the built-in part this was copied from or last updated to. Empty when it is not known.</summary>
    // #903, D28: the pack build's hash of the part's own data (not its symbols' and footprints'). Written by the copy and by
    // "update from the pack"; never on the form. Null on a copy made before it existed ("version unknown").
    public string? UpstreamVersion { get; set; }

    /// <summary>What the part is in a simulation: its model, and which pin is which node. Empty: the design proposes a model itself.</summary>
    // docs/mercator_simulation_PRD.md D16, D20. JSON as the window for a part's model writes it, a SPICE text of the user's included;
    // PcbSimulationText checks it on every save. Never on the form.
    public string? Simulation { get; set; }
}

/// <summary>One gate of a component: its name and its symbol (D6).</summary>
[ValueObject]
public partial class PcbComponentGate
{
    /// <summary>A, B, … for a part with several; empty for a part with one.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>The schematic symbol drawing this gate is shown as.</summary>
    // One of the owner's PcbSymbol drawings, picked from that query's list (§5.4 L7).
    [Reference(typeof(Drawing), "My_PcbSymbols")]
    public string? Symbol { get; set; }
}

/// <summary>One package of a component: its name and its footprint (D6).</summary>
[ValueObject]
public partial class PcbComponentFootprint
{
    /// <summary>The package's name, such as SOIC-8 or DIP-8.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>The footprint drawing the board shows it as.</summary>
    // One of the owner's PcbFootprint drawings, picked from that query's list (§5.4 L7).
    [Reference(typeof(Drawing), "My_PcbFootprints")]
    public string? Footprint { get; set; }
}

/// <summary>One row of the pin-to-pad table (D6): a gate's pin, and the pad it lands on in one package.</summary>
[ValueObject]
public partial class PcbComponentPinPad
{
    /// <summary>The package, by its name.</summary>
    public string Package { get; set; } = string.Empty;

    /// <summary>The gate, by its name; empty for a part with one.</summary>
    public string Gate { get; set; } = string.Empty;

    /// <summary>The pin's number on the symbol.</summary>
    public string Pin { get; set; } = string.Empty;

    /// <summary>The pad's number on the footprint.</summary>
    public string Pad { get; set; } = string.Empty;
}

/// <summary>A name and a value a bill of materials lists (D6).</summary>
[ValueObject]
public partial class PcbComponentParameter
{
    public string Name { get; set; } = string.Empty;
    public string Value { get; set; } = string.Empty;
}

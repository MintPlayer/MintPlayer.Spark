namespace Mercator.Entities;

/// <summary>
/// What a user keeps across drawings (docs/mercator_PRD.md D11, §5.42): one document per user. A document with nothing
/// set does not exist, so every default below is also what an absent document means.
/// </summary>
/// <remarks>
/// Outside Spark's model, like <see cref="DrawingContent"/>: only <see cref="Services.MercatorUserSettingsService"/>
/// reads and writes it, and an account's deletion takes it away.
/// </remarks>
public class MercatorUserSettings
{
    public string? Id { get; set; }

    /// <summary>
    /// The LINK mode a drawing takes when it stores none of its own (D11): linked linework, a vertex snapped to another
    /// shares its node. True when the user never chose.
    /// </summary>
    public bool LinkedByDefault { get; set; } = true;

    /// <summary>
    /// The keyboard preset (docs/mercator_shortcuts_PRD.md D13, D23): <c>autocad</c> or <c>pythagoras</c>. Absent means
    /// <c>pythagoras</c>.
    /// </summary>
    public string? ShortcutPreset { get; set; }

    /// <summary>The user's diff over the preset (D13): at most 500, in the stored form of §4.1a.</summary>
    public List<ShortcutChange> ShortcutChanges { get; set; } = [];

    /// <summary>
    /// How the drawings show their lines' weights (docs/mercator_styles_symbols_PRD.md D55): <c>printed</c> at the
    /// drawing's scale, <c>fixed</c> on the screen, or <c>off</c>. Absent means <c>printed</c>.
    /// </summary>
    public string? LineWeightDisplay { get; set; }

    /// <summary>
    /// The unit every length and coordinate is typed and shown in (docs/mercator_line_tools_PRD.md D21–D24): <c>mm</c>,
    /// <c>cm</c>, <c>m</c>, <c>km</c>, <c>in</c>, <c>ft</c>, <c>yd</c> or <c>mi</c>. Absent means <c>m</c>. Never reaches a drawing (D25).
    /// </summary>
    public string? LengthUnit { get; set; }

    /// <summary>The unit angles are typed and shown in (D24): <c>deg</c>, <c>gon</c> or <c>dms</c>. Absent means <c>gon</c>.</summary>
    public string? AngleUnit { get; set; }

    /// <summary>
    /// The tool set (docs/mercator_tool_customization_PRD.md D13, D23): <c>all</c>, <c>autocad</c> or <c>pythagoras</c>. Absent
    /// means the user never chose, which is <c>all</c>. It is a choice apart from <see cref="ShortcutPreset"/> (D24).
    /// </summary>
    public string? ToolPreset { get; set; }

    /// <summary>The user's diff over the tool set (D13): at most 500 changes to its windows, groups and buttons.</summary>
    public List<ToolChange> ToolChanges { get; set; } = [];

    /// <summary>
    /// Who makes the user's circuit boards (docs/mercator_pcb_quality_PRD.md Q-D21d): the id of a <c>PcbMaker</c>, which a new board
    /// takes over. Absent: never asked. Empty: asked, and the user does not know yet.
    /// </summary>
    public string? PcbMaker { get; set; }

    /// <summary>The sizes the user drew with last, per maker (Q-D21e): the next board of that maker starts with them.</summary>
    public List<PcbMakerSizes> PcbSizes { get; set; } = [];

    /// <summary>The document's id for a user.</summary>
    public static string IdOf(string userId) => $"MercatorUserSettings/{userId}";
}

/// <summary>
/// One change to a preset's bindings (docs/mercator_shortcuts_PRD.md §4.1a). <see cref="Kind"/> is <c>key</c>,
/// <c>alias</c> or <c>gesture</c>; <see cref="Op"/> is <c>add</c> or <c>remove</c>. An unknown <see cref="Command"/> is kept.
/// </summary>
public class ShortcutChange
{
    public string Command { get; set; } = "";
    public string Kind { get; set; } = "";
    public string Op { get; set; } = "";
    public string Value { get; set; } = "";
}

/// <summary>
/// One change to a tool set (docs/mercator_tool_customization_PRD.md §5.2), in the form <c>@mintplayer/preset-diff</c> gives
/// it. <see cref="Op"/> is <c>remove</c>, <c>place</c> or <c>set</c>. An id that names nothing is kept (SC14).
/// </summary>
public class ToolChange
{
    public string Op { get; set; } = "";
    /// <summary>
    /// A window (<c>draw</c>), a group (<c>draw/circles</c>), a flyout (<c>fly:circle</c>), a button (<c>cmd:line</c>), or the
    /// user's own (<c>u-…</c>).
    /// </summary>
    public string Id { get; set; } = "";
    /// <summary>Where a placed one stands. Null is the top level, so it is a window.</summary>
    public string? Parent { get; set; }
    /// <summary>The sibling it comes after, or null for the first.</summary>
    public string? After { get; set; }
    /// <summary>The sibling it comes before, for when <see cref="After"/> is gone.</summary>
    public string? Before { get; set; }
    /// <summary>What the user's own one is, or what they changed of the set's.</summary>
    public ToolChangeData? Data { get; set; }
}

/// <summary>A window's or a group's name, the command a button runs, or that it is a flyout: several buttons behind one.</summary>
public class ToolChangeData
{
    public string? Name { get; set; }
    public string? Command { get; set; }
    /// <summary>True for a flyout (docs/mercator_command_ui_PRD.md D9), and null for anything else.</summary>
    public bool? Flyout { get; set; }
}

/// <summary>
/// The sizes a user drew with last for one maker (docs/mercator_pcb_quality_PRD.md Q-D21e), in millimetres. A via's size and a
/// track's width are remembered apart: boards lit by hand have narrow tracks and wide vias.
/// </summary>
public class PcbMakerSizes
{
    /// <summary>The maker's id; empty for a board without one.</summary>
    public string Maker { get; set; } = "";
    public double Clearance { get; set; }
    public double TrackWidth { get; set; }
    public double ViaDiameter { get; set; }
    public double ViaDrill { get; set; }
}

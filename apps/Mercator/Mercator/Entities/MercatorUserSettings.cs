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

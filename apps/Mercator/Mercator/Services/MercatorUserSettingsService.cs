using System.Text.RegularExpressions;
using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>One change to a preset's bindings, as the client sends it (docs/mercator_shortcuts_PRD.md §4.1a).</summary>
public sealed record ShortcutChangeRequest(string? Command, string? Kind, string? Op, string? Value);

/// <summary>One change to a tool set, as the client sends it (docs/mercator_tool_customization_PRD.md §5.2).</summary>
public sealed record ToolChangeRequest(
    string? Op,
    string? Id,
    string? Parent = null,
    string? After = null,
    string? Before = null,
    ToolChangeDataRequest? Data = null);

/// <summary>
/// A PCB design's rules kept as the user's own preset (docs/mercator_pcb_PRD.md D13, §5.6 B7): its name, the board's minimums in
/// millimetres, and the date the user checked them against their fab (<c>yyyy-MM-dd</c>), or null.
/// </summary>
public sealed record PcbPresetRequest(
    string? Name,
    double MinClearance,
    double MinTrackWidth,
    double MinDrill,
    double MinAnnularRing,
    double MinHoleToHole,
    double CopperToEdge,
    double SilkToPad,
    double MinSilkWidth,
    string? Checked = null);

/// <summary>A window's or a group's name, or a button's command.</summary>
public sealed record ToolChangeDataRequest(string? Name = null, string? Command = null, bool? Flyout = null);

/// <summary>
/// What the caller may change of their settings: a member left out (null) is left as it is. An empty
/// <paramref name="ShortcutChanges"/> or <paramref name="ToolChanges"/> clears those changes.
/// </summary>
public sealed record UserSettingsRequest(
    bool? LinkedByDefault,
    string? ShortcutPreset = null,
    List<ShortcutChangeRequest>? ShortcutChanges = null,
    string? LineWeightDisplay = null,
    string? LengthUnit = null,
    string? AngleUnit = null,
    string? ToolPreset = null,
    List<ToolChangeRequest>? ToolChanges = null,
    List<PcbPresetRequest>? PcbPresets = null);

/// <summary>
/// The caller's own settings (docs/mercator_PRD.md D11, §5.42; docs/mercator_shortcuts_PRD.md D23;
/// docs/mercator_styles_symbols_PRD.md D55; docs/mercator_tool_customization_PRD.md D13): the LINK mode a drawing without
/// one of its own takes, the keyboard preset and the tool set, each with the user's changes over it, and how lines show
/// their weights.
/// Each call is about the signed-in user and no other, so there is no id in the request to forge.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MercatorUserSettingsService
{
    public const string DefaultPreset = "pythagoras";
    public const string DefaultLineWeightDisplay = "printed";
    public const string DefaultLengthUnit = "m";
    public const string DefaultAngleUnit = "gon";
    public const string DefaultToolPreset = "all";
    public const int MaxShortcutChanges = 500;
    public const int MaxToolChanges = 500;
    public const int MaxToolNameLength = 40;
    /// <summary>The most windows of a user's own.</summary>
    public const int MaxOwnToolWindows = 20;
    /// <summary>The most PCB rule presets of a user's own (D13).</summary>
    public const int MaxPcbPresets = 20;
    public const int MaxPcbPresetNameLength = 40;
    /// <summary>The largest minimum a preset may hold, in millimetres: no fab asks for more.</summary>
    public const double MaxPcbRule = 10;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MercatorAccess access;

    /// <summary>A command id, as the registry's ids are (<c>zoomExtents</c>, <c>circle2p</c>).</summary>
    [GeneratedRegex(@"^[a-z][A-Za-z0-9]{0,47}\z")]
    internal static partial Regex CommandId();

    /// <summary>
    /// What a tool change names: a window or a group in it (<c>draw</c>, <c>draw/circles</c>), a flyout (<c>fly:circle</c>), a
    /// button (<c>cmd:line</c>), or something of the user's own (<c>u-</c> and letters or digits).
    /// </summary>
    [GeneratedRegex(@"^(?:[a-z][A-Za-z0-9]{0,47}(?:/[a-z][A-Za-z0-9]{0,47})?|(?:cmd|fly):[a-z][A-Za-z0-9]{0,47}|u-[a-z0-9]{1,32})\z")]
    internal static partial Regex ToolId();

    /// <summary>An alias: it starts with a letter, so it cannot be mistaken for a coordinate.</summary>
    [GeneratedRegex(@"^[A-Z][A-Z0-9]{0,15}\z")]
    internal static partial Regex Alias();

    /// <summary>A gesture: <c>[Mod+][Shift+][Alt+]DoubleClick</c>.</summary>
    [GeneratedRegex(@"^(Mod\+)?(Shift\+)?(Alt\+)?DoubleClick\z")]
    internal static partial Regex Gesture();

    /// <summary>
    /// A key: modifiers in the fixed order, then one token. Groups: <c>mod</c>, <c>alt</c>, and <c>text</c> for a letter or
    /// digit (which a bare key, or one with only Shift, may not be). Punctuation is one printable character that is not a
    /// letter, digit or white space, and Shift is never written before it.
    /// </summary>
    [GeneratedRegex(@"^(?:(?<mod>Mod\+)?(?<shift>Shift\+)?(?<alt>Alt\+)?(?:(?<text>[A-Z]|Digit[0-9])|F(?:[1-9]|1[0-2])|Delete|Insert|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Backspace)|(?<mod>Mod\+)?(?<alt>Alt\+)?(?<punct>[^\p{L}\p{N}\s\p{C}]))\z")]
    internal static partial Regex Key();

    public async Task<IResult> GetAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var settings = await session.LoadAsync<MercatorUserSettings>(MercatorUserSettings.IdOf(userId), ct);
        return TypedResults.Ok(Shape(settings));
    }

    public async Task<IResult> SetAsync(UserSettingsRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (Validate(request) is { } refusal) return refusal;

        var id = MercatorUserSettings.IdOf(userId);
        var settings = await session.LoadAsync<MercatorUserSettings>(id, ct);
        if (settings is null)
        {
            settings = new MercatorUserSettings { Id = id };
            await session.StoreAsync(settings, id, ct);
        }
        if (request.LinkedByDefault is { } linked) settings.LinkedByDefault = linked;
        if (request.ShortcutPreset is { } preset) settings.ShortcutPreset = preset;
        if (request.LineWeightDisplay is { } weights) settings.LineWeightDisplay = weights;
        if (request.LengthUnit is { } lengthUnit) settings.LengthUnit = lengthUnit;
        if (request.AngleUnit is { } angleUnit) settings.AngleUnit = angleUnit;
        if (request.ShortcutChanges is { } changes)
        {
            settings.ShortcutChanges = changes
                .Select(c => new ShortcutChange
                {
                    Command = c.Command!,
                    Kind = c.Kind!,
                    Op = c.Op!,
                    Value = c.Value!,
                })
                .ToList();
        }
        if (request.ToolPreset is { } toolPreset) settings.ToolPreset = toolPreset;
        if (request.ToolChanges is { } toolChanges)
        {
            settings.ToolChanges = toolChanges
                .Select(c => new ToolChange
                {
                    Op = c.Op!,
                    Id = c.Id!,
                    Parent = c.Parent,
                    After = c.After,
                    Before = c.Before,
                    Data = c.Data is null ? null : new ToolChangeData { Name = c.Data.Name?.Trim(), Command = c.Data.Command, Flyout = c.Data.Flyout },
                })
                .ToList();
        }
        if (request.PcbPresets is { } presets)
        {
            settings.PcbPresets = presets
                .Select(p => new PcbRulesPreset
                {
                    Name = p.Name!.Trim(),
                    MinClearance = p.MinClearance,
                    MinTrackWidth = p.MinTrackWidth,
                    MinDrill = p.MinDrill,
                    MinAnnularRing = p.MinAnnularRing,
                    MinHoleToHole = p.MinHoleToHole,
                    CopperToEdge = p.CopperToEdge,
                    SilkToPad = p.SilkToPad,
                    MinSilkWidth = p.MinSilkWidth,
                    Checked = p.Checked,
                })
                .ToList();
        }
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(Shape(settings));
    }

    /// <summary>The wire shape of the settings, with the defaults of an absent document.</summary>
    internal static object Shape(MercatorUserSettings? settings) => new
    {
        linkedByDefault = settings?.LinkedByDefault ?? true,
        shortcutPreset = settings?.ShortcutPreset ?? DefaultPreset,
        lineWeightDisplay = settings?.LineWeightDisplay ?? DefaultLineWeightDisplay,
        lengthUnit = settings?.LengthUnit ?? DefaultLengthUnit,
        angleUnit = settings?.AngleUnit ?? DefaultAngleUnit,
        shortcutChanges = (settings?.ShortcutChanges ?? [])
            .Select(c => new { command = c.Command, kind = c.Kind, op = c.Op, value = c.Value })
            .ToList(),
        toolPreset = settings?.ToolPreset ?? DefaultToolPreset,
        toolChanges = (settings?.ToolChanges ?? [])
            .Select(c => new
            {
                op = c.Op,
                id = c.Id,
                parent = c.Parent,
                after = c.After,
                before = c.Before,
                data = c.Data is null ? null : new { name = c.Data.Name, command = c.Data.Command, flyout = c.Data.Flyout },
            })
            .ToList(),
        pcbPresets = (settings?.PcbPresets ?? [])
            .Select(p => new
            {
                name = p.Name,
                minClearance = p.MinClearance,
                minTrackWidth = p.MinTrackWidth,
                minDrill = p.MinDrill,
                minAnnularRing = p.MinAnnularRing,
                minHoleToHole = p.MinHoleToHole,
                copperToEdge = p.CopperToEdge,
                silkToPad = p.SilkToPad,
                minSilkWidth = p.MinSilkWidth,
                @checked = p.Checked,
            })
            .ToList(),
    };

    private static IResult? Validate(UserSettingsRequest request)
    {
        if (request.ShortcutPreset is { } preset && preset is not ("autocad" or "pythagoras"))
            return DrawingService.Problem(400, "settings.shortcutPreset", "The keyboard preset is autocad or pythagoras.");
        if (request.LineWeightDisplay is { } weights && weights is not ("printed" or "fixed" or "off"))
            return DrawingService.Problem(400, "settings.lineWeightDisplay", "Line weights show printed, fixed or off.");
        if (request.LengthUnit is { } lengthUnit && lengthUnit is not ("mm" or "cm" or "m" or "km" or "in" or "ft" or "yd" or "mi"))
            return DrawingService.Problem(400, "settings.lengthUnit", "The length unit is mm, cm, m, km, in, ft, yd or mi.");
        if (request.AngleUnit is { } angleUnit && angleUnit is not ("deg" or "gon" or "dms"))
            return DrawingService.Problem(400, "settings.angleUnit", "The angle unit is deg, gon or dms.");
        if (request.ToolPreset is { } toolPreset && toolPreset is not ("all" or "autocad" or "pythagoras"))
            return DrawingService.Problem(400, "settings.toolPreset", "The tool set is all, autocad or pythagoras.");
        return (request.ShortcutChanges is { } shortcuts ? ValidateShortcuts(shortcuts) : null)
            ?? (request.ToolChanges is { } tools ? ValidateTools(tools) : null)
            ?? (request.PcbPresets is { } presets ? ValidatePcbPresets(presets) : null);
    }

    private static IResult? ValidateShortcuts(List<ShortcutChangeRequest> changes)
    {
        if (changes.Count > MaxShortcutChanges)
            return DrawingService.Problem(400, "settings.shortcutChanges", $"At most {MaxShortcutChanges} shortcut changes can be stored.");
        foreach (var change in changes)
        {
            if (change is null || change.Command is null || !CommandId().IsMatch(change.Command))
                return DrawingService.Problem(400, "settings.shortcutCommand", "A command id starts with a lower-case letter and holds letters and digits.");
            if (change.Op is not ("add" or "remove"))
                return DrawingService.Problem(400, "settings.shortcutOp", "A change is add or remove.");
            var ok = change.Value is { } value && change.Kind switch
            {
                "key" => IsKey(value),
                "gesture" => Gesture().IsMatch(value),
                "alias" => Alias().IsMatch(value),
                _ => false,
            };
            if (change.Kind is not ("key" or "alias" or "gesture"))
                return DrawingService.Problem(400, "settings.shortcutKind", "A change is a key, an alias or a gesture.");
            if (!ok)
                return DrawingService.Problem(400, "settings.shortcutValue", $"'{change.Value}' is not a valid {change.Kind}.");
        }
        return null;
    }

    /// <summary>D13: at most 20 presets, each named once (1 to 40 characters), its minimums between 0 and 10 mm, its date a date.</summary>
    private static IResult? ValidatePcbPresets(List<PcbPresetRequest> presets)
    {
        if (presets.Count > MaxPcbPresets)
            return DrawingService.Problem(400, "settings.pcbPresets", $"At most {MaxPcbPresets} PCB presets can be stored.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var preset in presets)
        {
            var name = preset?.Name?.Trim();
            if (preset is null || string.IsNullOrEmpty(name) || name.Length > MaxPcbPresetNameLength || !names.Add(name))
                return DrawingService.Problem(400, "settings.pcbPresetName", $"A preset has a name of its own, of 1 to {MaxPcbPresetNameLength} characters.");
            double[] values = [preset.MinClearance, preset.MinTrackWidth, preset.MinDrill, preset.MinAnnularRing, preset.MinHoleToHole, preset.CopperToEdge, preset.SilkToPad, preset.MinSilkWidth];
            if (values.Any(v => !double.IsFinite(v) || v < 0 || v > MaxPcbRule))
                return DrawingService.Problem(400, "settings.pcbPresetRule", $"A preset's minimums are between 0 and {MaxPcbRule} mm.");
            if (preset.Checked is { } date && !DateOnly.TryParseExact(date, "yyyy-MM-dd", out _))
                return DrawingService.Problem(400, "settings.pcbPresetChecked", "A preset's date is yyyy-MM-dd.");
        }
        return null;
    }

    private static IResult? ValidateTools(List<ToolChangeRequest> changes)
    {
        if (changes.Count > MaxToolChanges)
            return DrawingService.Problem(400, "settings.toolChanges", $"At most {MaxToolChanges} tool changes can be stored.");
        foreach (var change in changes)
        {
            if (change is null || change.Op is not ("remove" or "place" or "set"))
                return DrawingService.Problem(400, "settings.toolOp", "A tool change is remove, place or set.");
            if (change.Id is null || new[] { change.Id, change.Parent, change.After, change.Before }.Any(id => id is not null && !ToolId().IsMatch(id)))
                return DrawingService.Problem(400, "settings.toolId", "A tool change names a window, a group or a button by its id.");
            if (change.Op != "place" && (change.Parent ?? change.After ?? change.Before) is not null)
                return DrawingService.Problem(400, "settings.toolPlace", "Only a place has a parent and neighbours.");
            // The user's own ones come with what they are; one of the set is moved without.
            var needsData = change.Op == "set" || (change.Op == "place" && change.Id.StartsWith("u-", StringComparison.Ordinal));
            if (needsData != change.Data is not null)
                return DrawingService.Problem(400, "settings.toolData", "What the user made or renamed comes with its data, and nothing else does.");
            if (change.Data is null) continue;
            var (hasName, hasCommand, isFlyout) = (change.Data.Name is not null, change.Data.Command is not null, change.Data.Flyout is true);
            if (new[] { hasName, hasCommand, isFlyout }.Count(has => has) != 1 || change.Data.Flyout is false || (change.Op == "set" && !hasName))
                return DrawingService.Problem(400, "settings.toolData", "A window or a group has a name, a button a command, and a flyout neither.");
            if (change.Data.Name is { } name && (name.Trim() is not { Length: > 0 and <= MaxToolNameLength } || name.Any(char.IsControl)))
                return DrawingService.Problem(400, "settings.toolName", $"A name has 1 to {MaxToolNameLength} characters.");
            if (change.Data.Command is { } command && !CommandId().IsMatch(command))
                return DrawingService.Problem(400, "settings.toolCommand", "A command id starts with a lower-case letter and holds letters and digits.");
        }
        if (changes.Count(c => c.Op == "place" && c.Parent is null && c.Data is not null) > MaxOwnToolWindows)
            return DrawingService.Problem(400, "settings.toolWindows", $"At most {MaxOwnToolWindows} windows can be your own.");
        return null;
    }

    private static bool IsKey(string value)
    {
        var m = Key().Match(value);
        if (!m.Success) return false;
        // A bare letter or digit, or one with only Shift, types into the command line (D9).
        if (m.Groups["text"].Success && !m.Groups["mod"].Success && !m.Groups["alt"].Success) return false;
        return true;
    }
}

using System.Text.RegularExpressions;
using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>One change to a preset's bindings, as the client sends it (docs/mercator_shortcuts_PRD.md §4.1a).</summary>
public sealed record ShortcutChangeRequest(string? Command, string? Kind, string? Op, string? Value);

/// <summary>
/// What the caller may change of their settings: a member left out (null) is left as it is. An empty
/// <paramref name="ShortcutChanges"/> clears the changes.
/// </summary>
public sealed record UserSettingsRequest(
    bool? LinkedByDefault,
    string? ShortcutPreset = null,
    List<ShortcutChangeRequest>? ShortcutChanges = null,
    string? LineWeightDisplay = null,
    string? LengthUnit = null,
    string? AngleUnit = null);

/// <summary>
/// The caller's own settings (docs/mercator_PRD.md D11, §5.42; docs/mercator_shortcuts_PRD.md D23;
/// docs/mercator_styles_symbols_PRD.md D55): the LINK mode a drawing without one of its own takes, the keyboard preset
/// with the user's changes over it, and how lines show their weights.
/// Each call is about the signed-in user and no other, so there is no id in the request to forge.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class MercatorUserSettingsService
{
    public const string DefaultPreset = "pythagoras";
    public const string DefaultLineWeightDisplay = "printed";
    public const string DefaultLengthUnit = "m";
    public const string DefaultAngleUnit = "gon";
    public const int MaxShortcutChanges = 500;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MercatorAccess access;

    /// <summary>A command id, as the registry's ids are (<c>zoomExtents</c>, <c>circle2p</c>).</summary>
    [GeneratedRegex(@"^[a-z][A-Za-z0-9]{0,47}\z")]
    internal static partial Regex CommandId();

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
        if (request.ShortcutChanges is not { } changes) return null;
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

    private static bool IsKey(string value)
    {
        var m = Key().Match(value);
        if (!m.Success) return false;
        // A bare letter or digit, or one with only Shift, types into the command line (D9).
        if (m.Groups["text"].Success && !m.Groups["mod"].Success && !m.Groups["alt"].Success) return false;
        return true;
    }
}

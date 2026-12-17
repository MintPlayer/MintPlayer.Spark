using System.Linq.Expressions;
using Mercator.Entities;
using Mercator.LookupReferences;
using MintPlayer.Spark.Abstractions.Authorization;
using static Mercator.LookupReferences.EMercatorDrawingKind;

namespace Mercator.Services;

/// <summary>
/// The PCB drawing kinds (docs/mercator_pcb_PRD.md D1, D6, D24, D25): the right that makes and lists each, and the quota it
/// counts against. A drawing and a style drawing are no PCB kind: they share <see cref="MercatorQuotas.MaxDrawings"/>, and
/// My drawings lists only them.
/// </summary>
public static class PcbKinds
{
    /// <summary>The custom actions that make each PCB kind; their rights also list the kind (D25).</summary>
    public const string NewPcbDesign = "NewPcbDesign";
    public const string NewPcbSymbol = "NewPcbSymbol";
    public const string NewPcbFootprint = "NewPcbFootprint";

    public static bool IsPcb(EMercatorDrawingKind kind) => kind is PcbDesign or PcbSymbol or PcbFootprint;

    /// <summary>A library part, which has a library and may have been copied from a built-in part (D6, D8): a symbol or a footprint.</summary>
    public static bool IsPart(EMercatorDrawingKind kind) => kind is PcbSymbol or PcbFootprint;

    /// <summary>The longest library name, as a folder's (D6, §5.4 L8).</summary>
    public const int MaxLibraryLength = 200;

    /// <summary>The longest upstream name, <c>source/library:name</c>.</summary>
    public const int MaxUpstreamLength = 500;

    /// <summary>A library name trimmed, or null for none; longer than <see cref="MaxLibraryLength"/> it is refused.</summary>
    public static bool TryLibrary(string? value, out string? library)
    {
        library = string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        return library is null || library.Length <= MaxLibraryLength;
    }

    /// <summary>
    /// A built-in part's name, <c>source/library:name</c>, split (D8, §5.4 L8): a source in lower-case letters (kicad, librepcb), then
    /// a library and a name, neither empty. A library has no colon (KiCad's references are <c>library:name</c>), and a name may
    /// hold one, so the first colon splits.
    /// </summary>
    public static bool TryUpstream(string? value, out (string Source, string Library, string Name) part)
    {
        part = default;
        if (string.IsNullOrEmpty(value) || value.Length > MaxUpstreamLength) return false;
        var slash = value.IndexOf('/');
        if (slash <= 0 || !value[..slash].All(char.IsAsciiLetterLower)) return false;
        var colon = value.IndexOf(':', slash + 1);
        if (colon <= slash + 1 || colon == value.Length - 1) return false;
        part = (value[..slash], value[(slash + 1)..colon], value[(colon + 1)..]);
        return true;
    }

    /// <summary>The hash a pack build stamps on a part (#903, D28): lower-case hexadecimal, 32 digits. Its own shape is the build's.</summary>
    public static bool TryVersion(string? value)
        => value is { Length: 32 } && value.All(c => char.IsAsciiDigit(c) || c is >= 'a' and <= 'f');

    /// <summary>The custom action whose right makes and lists <paramref name="kind"/>; null for a drawing kind, which needs none.</summary>
    public static string? ActionOf(EMercatorDrawingKind kind) => kind switch
    {
        PcbDesign => NewPcbDesign,
        PcbSymbol => NewPcbSymbol,
        PcbFootprint => NewPcbFootprint,
        _ => null,
    };

    /// <summary>Whether the caller holds <paramref name="kind"/>'s right (D25): always for a drawing kind.</summary>
    public static async Task<bool> MayAsync(IPermissionService permissions, EMercatorDrawingKind kind, CancellationToken ct)
        => ActionOf(kind) is not { } action || await permissions.IsAllowedAsync(action, nameof(Entities.Drawing), ct);

    /// <summary>Whether the caller holds the right of any PCB kind (D25): the PCB folder tree is theirs then.</summary>
    public static async Task<bool> MayAnyAsync(IPermissionService permissions, CancellationToken ct)
        => await MayAsync(permissions, PcbDesign, ct) || await MayAsync(permissions, PcbSymbol, ct) || await MayAsync(permissions, PcbFootprint, ct);

    /// <summary>How many of <paramref name="kind"/> a user may have (D24); drawings and style drawings count together.</summary>
    public static int QuotaOf(EMercatorDrawingKind kind, MercatorQuotas quotas) => kind switch
    {
        PcbDesign => quotas.MaxPcbDesigns,
        PcbSymbol => quotas.MaxPcbSymbols,
        PcbFootprint => quotas.MaxPcbFootprints,
        _ => quotas.MaxDrawings,
    };

    /// <summary>Whether two kinds count against the same quota: drawings and style drawings together, a PCB kind alone.</summary>
    public static bool CountTogether(EMercatorDrawingKind a, EMercatorDrawingKind b)
        => IsPcb(a) || IsPcb(b) ? a == b : true;

    /// <summary>
    /// The drawings that count with <paramref name="kind"/>: that kind for a PCB kind, and every drawing that is no PCB kind
    /// otherwise.
    /// </summary>
    /// <remarks>
    /// The drawing kinds are matched by what they are not. A drawing stored before kinds existed has no <c>Kind</c> field
    /// (styles PRD D18), and RavenDB matches no absent field with <c>==</c>, while <c>!=</c> does match it.
    /// </remarks>
    public static Expression<Func<Drawing, bool>> CountedWith(EMercatorDrawingKind kind) => kind switch
    {
        PcbDesign => d => d.Kind == PcbDesign,
        PcbSymbol => d => d.Kind == PcbSymbol,
        PcbFootprint => d => d.Kind == PcbFootprint,
        _ => d => d.Kind != PcbDesign && d.Kind != PcbSymbol && d.Kind != PcbFootprint,
    };

    /// <summary>The refusal's code past <paramref name="kind"/>'s quota: <c>quota.drawings</c>, or the PCB kind's own.</summary>
    public static string QuotaCode(EMercatorDrawingKind kind) => kind switch
    {
        PcbDesign => "quota.pcbDesigns",
        PcbSymbol => "quota.pcbSymbols",
        PcbFootprint => "quota.pcbFootprints",
        _ => "quota.drawings",
    };

    /// <summary>The English fallback of <see cref="QuotaCode"/>, with the count and the limit.</summary>
    public static string QuotaEnglish(EMercatorDrawingKind kind, long count, int max) => kind switch
    {
        PcbDesign => $"You have {count} PCB designs, the most allowed is {max}. Delete one first.",
        PcbSymbol => $"You have {count} schematic symbols, the most allowed is {max}. Delete one first.",
        PcbFootprint => $"You have {count} footprints, the most allowed is {max}. Delete one first.",
        _ => $"You have {count} drawings, the most allowed is {max}. Delete one first.",
    };
}

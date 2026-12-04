using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>How a shape's lineweight is given (docs/mercator_PRD.md §5.55, D73).</summary>
public enum EMercatorLineweightMode
{
    /// <summary>The layer's: -1 as the drawing stores it.</summary>
    ByLayer,

    /// <summary>The block's the shape is inserted with: -2.</summary>
    ByBlock,

    /// <summary>The drawing's default lineweight ($LWDEFAULT): -3.</summary>
    Default,

    /// <summary>The shape's own, in millimetres in the field the mode shows, rounded to a supported weight (D74).</summary>
    Value,
}

/// <summary>
/// The lineweight's mode, a fixed list (D73): <see cref="MercatorStyleMode"/>'s modes and Default, which a drawing can
/// hold and which is neither ByLayer nor ByBlock.
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorLineweightMode : TransientLookupReference<EMercatorLineweightMode>
{
    private MercatorLineweightMode() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorLineweightMode> Items { get; } =
    [
        new MercatorLineweightMode
        {
            Key = EMercatorLineweightMode.ByLayer,
            Values = _TS("ByLayer", "ByLayer", "ByLayer"),
        },
        new MercatorLineweightMode
        {
            Key = EMercatorLineweightMode.ByBlock,
            Values = _TS("ByBlock", "ByBlock", "ByBlock"),
        },
        new MercatorLineweightMode
        {
            Key = EMercatorLineweightMode.Default,
            Values = _TS("Default", "Par défaut", "Standaard"),
        },
        new MercatorLineweightMode
        {
            Key = EMercatorLineweightMode.Value,
            Values = _TS("Specific value", "Valeur spécifique", "Specifieke waarde"),
        },
    ];
}

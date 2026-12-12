using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>How a shape's linetype or transparency is given (docs/mercator_PRD.md §5.55, D72/D73).</summary>
public enum EMercatorStyleMode
{
    /// <summary>The layer's.</summary>
    ByLayer,

    /// <summary>The block's the shape is inserted with.</summary>
    ByBlock,

    /// <summary>The shape's own, in the field the mode shows.</summary>
    Value,
}

/// <summary>
/// The mode of a style property that has ByLayer and ByBlock, a fixed list: the first dropdown of the Linetype and the
/// Transparency group, whose Specific value shows the field with the value (D72). ByLayer and ByBlock are never also
/// entries of that field.
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorStyleMode : TransientLookupReference<EMercatorStyleMode>
{
    private MercatorStyleMode() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorStyleMode> Items { get; } =
    [
        new MercatorStyleMode
        {
            Key = EMercatorStyleMode.ByLayer,
            Values = _TS("ByLayer", "ByLayer", "ByLayer"),
        },
        new MercatorStyleMode
        {
            Key = EMercatorStyleMode.ByBlock,
            Values = _TS("ByBlock", "ByBlock", "ByBlock"),
        },
        new MercatorStyleMode
        {
            Key = EMercatorStyleMode.Value,
            Values = _TS("Specific value", "Valeur spécifique", "Specifieke waarde"),
        },
    ];
}

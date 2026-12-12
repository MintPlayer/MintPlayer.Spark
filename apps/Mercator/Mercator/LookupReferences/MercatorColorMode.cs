using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>How a shape's colour is given (docs/spark_client_objects_PRD.md D14).</summary>
public enum EMercatorColorMode
{
    /// <summary>The layer's colour: AutoCAD Color Index 256.</summary>
    ByLayer,

    /// <summary>The colour of the block the shape is inserted with: index 0.</summary>
    ByBlock,

    /// <summary>One of the 255 AutoCAD Color Index colours, which plot styles (CTB) map.</summary>
    Index,

    /// <summary>A true colour, #rrggbb.</summary>
    TrueColor,
}

/// <summary>
/// The colour modes of the properties sidebar's <c>MercatorShape</c>, a fixed list (D17). Choosing one refreshes the
/// object, which shows the index grid or the true-colour picker (D14).
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorColorMode : TransientLookupReference<EMercatorColorMode>
{
    private MercatorColorMode() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorColorMode> Items { get; } =
    [
        new MercatorColorMode
        {
            Key = EMercatorColorMode.ByLayer,
            Values = _TS("ByLayer", "ByLayer", "ByLayer"),
        },
        new MercatorColorMode
        {
            Key = EMercatorColorMode.ByBlock,
            Values = _TS("ByBlock", "ByBlock", "ByBlock"),
        },
        new MercatorColorMode
        {
            Key = EMercatorColorMode.Index,
            Values = _TS("Index colour", "Couleur d'index", "Indexkleur"),
        },
        new MercatorColorMode
        {
            Key = EMercatorColorMode.TrueColor,
            Values = _TS("True colour", "Couleur vraie", "Echte kleur"),
        },
    ];
}

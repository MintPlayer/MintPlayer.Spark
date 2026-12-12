using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>How a plane is filled (docs/mercator_styles_symbols_PRD.md D34).</summary>
public enum EMercatorFillKind
{
    Solid,
    Pattern,
    Shading,
    None,
}

/// <summary>
/// The Fill dropdown of the Style dialog's Plane tab: solid, a hatch pattern, a shading (a solid at a percentage), or no
/// fill. The row's value is the key in lower case (<c>solid</c>, <c>pattern</c>, <c>shading</c>, <c>none</c>).
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorFillKind : TransientLookupReference<EMercatorFillKind>
{
    private MercatorFillKind() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorFillKind> Items { get; } =
    [
        new MercatorFillKind
        {
            Key = EMercatorFillKind.Solid,
            Values = _TS("Solid", "Plein", "Effen"),
        },
        new MercatorFillKind
        {
            Key = EMercatorFillKind.Pattern,
            Values = _TS("Pattern", "Motif", "Patroon"),
        },
        new MercatorFillKind
        {
            Key = EMercatorFillKind.Shading,
            Values = _TS("Shading", "Grisé", "Arcering"),
        },
        new MercatorFillKind
        {
            Key = EMercatorFillKind.None,
            Values = _TS("None", "Aucun", "Geen"),
        },
    ];
}

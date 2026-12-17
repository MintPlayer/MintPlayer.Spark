using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>The shape of a pad's copper (docs/mercator_pcb_PRD.md D18): the CAD library's <c>PcbPadShape</c>, by member name.</summary>
public enum EMercatorPcbPadShape
{
    Round,
    Rect,
    RoundRect,
    Oblong,
    Octagon,
    Custom,
}

/// <summary>A pad's shape: the Shape dropdown of a selected pad in the properties sidebar's <c>MercatorShape</c> (§5.4 L6).</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorPcbPadShape : TransientLookupReference<EMercatorPcbPadShape>
{
    private MercatorPcbPadShape() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorPcbPadShape> Items { get; } =
    [
        new MercatorPcbPadShape
        {
            Key = EMercatorPcbPadShape.Round,
            Values = _TS("Round", "Ronde", "Rond"),
        },
        new MercatorPcbPadShape
        {
            Key = EMercatorPcbPadShape.Rect,
            Values = _TS("Rectangle", "Rectangle", "Rechthoek"),
        },
        new MercatorPcbPadShape
        {
            Key = EMercatorPcbPadShape.RoundRect,
            Values = _TS("Rounded rectangle", "Rectangle arrondi", "Afgeronde rechthoek"),
        },
        new MercatorPcbPadShape
        {
            Key = EMercatorPcbPadShape.Oblong,
            Values = _TS("Oblong", "Oblongue", "Langwerpig"),
        },
        new MercatorPcbPadShape
        {
            Key = EMercatorPcbPadShape.Octagon,
            Values = _TS("Octagon", "Octogone", "Achthoek"),
        },
        new MercatorPcbPadShape
        {
            Key = EMercatorPcbPadShape.Custom,
            Values = _TS("Custom outline", "Contour libre", "Eigen omtrek"),
        },
    ];
}

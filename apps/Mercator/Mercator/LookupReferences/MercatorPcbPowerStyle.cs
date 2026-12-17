using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>The glyph a power port shows (docs/mercator_pcb_PRD.md §5.5 C1): the CAD library's <c>PcbPowerStyle</c>, by member name.</summary>
public enum EMercatorPcbPowerStyle
{
    Ground,
    Bar,
    Arrow,
    Circle,
}

/// <summary>A power port's glyph: the Style dropdown of a selected label in the properties sidebar's <c>MercatorShape</c> (§5.5 C1).</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorPcbPowerStyle : TransientLookupReference<EMercatorPcbPowerStyle>
{
    private MercatorPcbPowerStyle() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorPcbPowerStyle> Items { get; } =
    [
        new MercatorPcbPowerStyle
        {
            Key = EMercatorPcbPowerStyle.Ground,
            Values = _TS("Ground", "Masse", "Massa"),
        },
        new MercatorPcbPowerStyle
        {
            Key = EMercatorPcbPowerStyle.Bar,
            Values = _TS("Bar", "Barre", "Balk"),
        },
        new MercatorPcbPowerStyle
        {
            Key = EMercatorPcbPowerStyle.Arrow,
            Values = _TS("Arrow", "Flèche", "Pijl"),
        },
        new MercatorPcbPowerStyle
        {
            Key = EMercatorPcbPowerStyle.Circle,
            Values = _TS("Circle", "Cercle", "Cirkel"),
        },
    ];
}

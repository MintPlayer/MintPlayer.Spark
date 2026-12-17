using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>What a pad is (docs/mercator_pcb_PRD.md D18): the CAD library's <c>PcbPadKind</c>, by member name.</summary>
public enum EMercatorPcbPadKind
{
    PlatedHole,
    Hole,
    Smd,
    EdgeConnector,
    Aperture,
}

/// <summary>A pad's kind: the Kind dropdown of a selected pad in the properties sidebar's <c>MercatorShape</c> (§5.4 L6).</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorPcbPadKind : TransientLookupReference<EMercatorPcbPadKind>
{
    private MercatorPcbPadKind() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorPcbPadKind> Items { get; } =
    [
        new MercatorPcbPadKind
        {
            Key = EMercatorPcbPadKind.PlatedHole,
            Values = _TS("Plated through-hole", "Trou métallisé", "Doorgemetalliseerd gat"),
        },
        new MercatorPcbPadKind
        {
            Key = EMercatorPcbPadKind.Hole,
            Values = _TS("Non-plated hole", "Trou non métallisé", "Gat zonder metallisatie"),
        },
        new MercatorPcbPadKind
        {
            Key = EMercatorPcbPadKind.Smd,
            Values = _TS("SMD", "CMS", "SMD"),
        },
        new MercatorPcbPadKind
        {
            Key = EMercatorPcbPadKind.EdgeConnector,
            Values = _TS("Edge connector", "Connecteur de bord", "Randconnector"),
        },
        new MercatorPcbPadKind
        {
            Key = EMercatorPcbPadKind.Aperture,
            Values = _TS("Aperture only", "Ouverture seulement", "Alleen opening"),
        },
    ];
}

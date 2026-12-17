using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>What a schematic label is (docs/mercator_pcb_PRD.md D4): the CAD library's <c>PcbLabelKind</c>, by member name.</summary>
public enum EMercatorPcbLabelKind
{
    Local,
    Global,
    Power,
}

/// <summary>A label's kind: the Kind dropdown of a selected label in the properties sidebar's <c>MercatorShape</c> (§5.5 C1).</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorPcbLabelKind : TransientLookupReference<EMercatorPcbLabelKind>
{
    private MercatorPcbLabelKind() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorPcbLabelKind> Items { get; } =
    [
        new MercatorPcbLabelKind
        {
            Key = EMercatorPcbLabelKind.Local,
            Values = _TS("Net label (this sheet)", "Étiquette de net (cette feuille)", "Netlabel (dit blad)"),
        },
        new MercatorPcbLabelKind
        {
            Key = EMercatorPcbLabelKind.Global,
            Values = _TS("Global label (every sheet)", "Étiquette globale (toutes les feuilles)", "Globaal label (alle bladen)"),
        },
        new MercatorPcbLabelKind
        {
            Key = EMercatorPcbLabelKind.Power,
            Values = _TS("Power port", "Port d'alimentation", "Voedingspunt"),
        },
    ];
}

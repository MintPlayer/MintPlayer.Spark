using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>Whose file names a maker's files get (docs/mercator_pcb_PRD.md §5.7): the client's <c>FabHouse</c>, in lower case.</summary>
public enum EMercatorFabFiles
{
    /// <summary>No fab's: KiCad's names, which every fab can read.</summary>
    Generic,
    Jlcpcb,
    Pcbway,
    Eurocircuits,
    Aisler,
}

/// <summary>The file names of a maker of boards.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorFabFiles : TransientLookupReference<EMercatorFabFiles>
{
    private MercatorFabFiles() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorFabFiles> Items { get; } =
    [
        new MercatorFabFiles
        {
            Key = EMercatorFabFiles.Generic,
            Values = _TS("General names", "Noms généraux", "Algemene namen"),
        },
        new MercatorFabFiles
        {
            Key = EMercatorFabFiles.Jlcpcb,
            Values = _TS("JLCPCB's", "Ceux de JLCPCB", "Die van JLCPCB"),
        },
        new MercatorFabFiles
        {
            Key = EMercatorFabFiles.Pcbway,
            Values = _TS("PCBWay's", "Ceux de PCBWay", "Die van PCBWay"),
        },
        new MercatorFabFiles
        {
            Key = EMercatorFabFiles.Eurocircuits,
            Values = _TS("Eurocircuits'", "Ceux d'Eurocircuits", "Die van Eurocircuits"),
        },
        new MercatorFabFiles
        {
            Key = EMercatorFabFiles.Aisler,
            Values = _TS("Aisler's", "Ceux d'Aisler", "Die van Aisler"),
        },
    ];
}

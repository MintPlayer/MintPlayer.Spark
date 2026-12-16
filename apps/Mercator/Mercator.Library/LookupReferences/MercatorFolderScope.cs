using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>Whose tree a folder is in (docs/mercator_pcb_PRD.md D1): the drawings' or the PCB designs and parts'.</summary>
public enum EMercatorFolderScope
{
    /// <summary>
    /// The drawings' tree. The zero value on purpose: a folder stored before scopes existed is a drawings folder, and the
    /// stored data needs no migration.
    /// </summary>
    Drawings,

    /// <summary>The PCB tree: PCB designs, schematic symbols and footprints.</summary>
    Pcb,
}

/// <summary>The scope of a <c>Folder</c>, a fixed list. A drawing is filed only into a folder of its own scope.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorFolderScope : TransientLookupReference<EMercatorFolderScope>
{
    private MercatorFolderScope() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorFolderScope> Items { get; } =
    [
        new MercatorFolderScope
        {
            Key = EMercatorFolderScope.Drawings,
            Values = _TS("Drawings", "Dessins", "Tekeningen"),
        },
        new MercatorFolderScope
        {
            Key = EMercatorFolderScope.Pcb,
            Values = _TS("PCB", "Circuits imprimés", "Printplaten"),
        },
    ];
}

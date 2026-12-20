using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>
/// How a maker reads the turn of a part on the bottom in the pick-and-place file (docs/mercator_pcb_quality_PRD.md Q-D25): the
/// same part is turned the other way when it is looked at from below.
/// </summary>
public enum EMercatorBottomParts
{
    /// <summary>Nobody checked it: the file is written as seen from above, and FAB says so.</summary>
    NotChecked,
    SeenFromAbove,
    SeenFromBelow,
}

/// <summary>A maker's reading of the parts on the bottom.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorBottomParts : TransientLookupReference<EMercatorBottomParts>
{
    private MercatorBottomParts() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorBottomParts> Items { get; } =
    [
        new MercatorBottomParts
        {
            Key = EMercatorBottomParts.NotChecked,
            Values = _TS("Not checked", "Non vérifié", "Niet nagekeken"),
        },
        new MercatorBottomParts
        {
            Key = EMercatorBottomParts.SeenFromAbove,
            Values = _TS("As seen from above", "Vus du dessus", "Van boven gezien"),
        },
        new MercatorBottomParts
        {
            Key = EMercatorBottomParts.SeenFromBelow,
            Values = _TS("As seen from below", "Vus du dessous", "Van onder gezien"),
        },
    ];
}

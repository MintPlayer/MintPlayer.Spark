using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>
/// The state of a layer, saved with the drawing (docs/mercator_styles_symbols_PRD.md D14, D43). What each allows:
/// Edit draws, snaps, picks and edits; Snap draws and snaps; Frozen draws; Hidden does nothing. In DWG and DXF the states
/// map to Locked, Locked with MERCATOR xdata <c>noSnap</c>, and Frozen (D43's table).
/// </summary>
public enum EMercatorLayerMode
{
    Edit,
    Snap,
    Frozen,
    Hidden,
}

/// <summary>
/// The one dropdown of a layer's state in the layers panel: it replaces the on, freeze and lock toggles (D14). The panel's
/// <c>MercatorLayer</c> client object has it as its <c>Mode</c> attribute.
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorLayerMode : TransientLookupReference<EMercatorLayerMode>
{
    private MercatorLayerMode() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorLayerMode> Items { get; } =
    [
        new MercatorLayerMode
        {
            Key = EMercatorLayerMode.Edit,
            Values = _TS("Edit", "Modifier", "Bewerken"),
        },
        new MercatorLayerMode
        {
            Key = EMercatorLayerMode.Snap,
            Values = _TS("Snap", "Accrochage", "Snap"),
        },
        new MercatorLayerMode
        {
            Key = EMercatorLayerMode.Frozen,
            Values = _TS("Frozen", "Gelé", "Bevroren"),
        },
        new MercatorLayerMode
        {
            Key = EMercatorLayerMode.Hidden,
            Values = _TS("Hidden", "Masqué", "Verborgen"),
        },
    ];
}

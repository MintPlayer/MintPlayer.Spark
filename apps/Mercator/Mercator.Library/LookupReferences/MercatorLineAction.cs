using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>What a word does at its point (docs/mercator_surveying_PRD.md D15).</summary>
public enum EMercatorLineAction
{
    Start,
    End,

    /// <summary>Ends the line, and joins it to its first point.</summary>
    Close,

    /// <summary>The point lies on an arc, as do the two it belongs with.</summary>
    ArcPoint,

    /// <summary>This point and those after it lie on an arc, up to <see cref="ArcEnd"/>.</summary>
    ArcStart,
    ArcEnd,
}

/// <summary>The actions a code library's words can have.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorLineAction : TransientLookupReference<EMercatorLineAction>
{
    private MercatorLineAction() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorLineAction> Items { get; } =
    [
        new MercatorLineAction
        {
            Key = EMercatorLineAction.Start,
            Values = _TS("Start a line", "Commencer une ligne", "Lijn beginnen"),
        },
        new MercatorLineAction
        {
            Key = EMercatorLineAction.End,
            Values = _TS("End the line", "Terminer la ligne", "Lijn beëindigen"),
        },
        new MercatorLineAction
        {
            Key = EMercatorLineAction.Close,
            Values = _TS("Close the line", "Fermer la ligne", "Lijn sluiten"),
        },
        new MercatorLineAction
        {
            Key = EMercatorLineAction.ArcPoint,
            Values = _TS("Point on an arc", "Point sur un arc", "Punt op een boog"),
        },
        new MercatorLineAction
        {
            Key = EMercatorLineAction.ArcStart,
            Values = _TS("Start an arc", "Commencer un arc", "Boog beginnen"),
        },
        new MercatorLineAction
        {
            Key = EMercatorLineAction.ArcEnd,
            Values = _TS("End the arc", "Terminer l'arc", "Boog beëindigen"),
        },
    ];
}

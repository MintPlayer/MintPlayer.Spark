using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>What the points of a code draw (docs/mercator_surveying_PRD.md D13).</summary>
public enum EMercatorFeatureKind
{
    /// <summary>Nothing but themselves, with a symbol if the code has one.</summary>
    Point,

    /// <summary>A line from point to point.</summary>
    Line,

    /// <summary>A line that always closes.</summary>
    Area,
}

/// <summary>The kind of a code library's feature.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorFeatureKind : TransientLookupReference<EMercatorFeatureKind>
{
    private MercatorFeatureKind() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorFeatureKind> Items { get; } =
    [
        new MercatorFeatureKind
        {
            Key = EMercatorFeatureKind.Point,
            Values = _TS("Point", "Point", "Punt"),
        },
        new MercatorFeatureKind
        {
            Key = EMercatorFeatureKind.Line,
            Values = _TS("Line", "Ligne", "Lijn"),
        },
        new MercatorFeatureKind
        {
            Key = EMercatorFeatureKind.Area,
            Values = _TS("Area", "Surface", "Vlak"),
        },
    ];
}

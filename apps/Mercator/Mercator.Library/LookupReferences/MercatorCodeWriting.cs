using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>How a word is written with its code (docs/mercator_surveying_PRD.md D15).</summary>
public enum EMercatorCodeWriting
{
    /// <summary><c>ml s</c>, as Trimble and Civil 3D have it.</summary>
    Spaced,

    /// <summary><c>mls</c>, as Pythagoras has it.</summary>
    Glued,
}

/// <summary>The way a code library writes its words.</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorCodeWriting : TransientLookupReference<EMercatorCodeWriting>
{
    private MercatorCodeWriting() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorCodeWriting> Items { get; } =
    [
        new MercatorCodeWriting
        {
            Key = EMercatorCodeWriting.Spaced,
            Values = _TS("Behind a space (ml s)", "Après une espace (ml s)", "Na een spatie (ml s)"),
        },
        new MercatorCodeWriting
        {
            Key = EMercatorCodeWriting.Glued,
            Values = _TS("Against the code (mls)", "Collé au code (mls)", "Tegen de code (mls)"),
        },
    ];
}

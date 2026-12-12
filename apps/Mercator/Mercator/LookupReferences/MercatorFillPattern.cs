using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>The built-in hatch patterns (docs/mercator_styles_symbols_PRD.md D33), by the names of <c>BUILT_IN_PATTERNS</c> in PascalCase.</summary>
public enum EMercatorFillPattern
{
    Horizontal,
    Diagonal,
    DiagonalBack,
    Cross,
    DiagonalCross,
    Bies,
    BiesDouble,
    BiesOpen,
    BiesDoubleOpen,
    Brick,
    Grass,
    Water,
    Concrete,
}

/// <summary>
/// The Pattern dropdown of the Plane tab. The row's value is the pattern's name (<c>DIAGONAL_BACK</c>), which the client
/// maps from and to the key (<c>DiagonalBack</c>).
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorFillPattern : TransientLookupReference<EMercatorFillPattern>
{
    private MercatorFillPattern() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorFillPattern> Items { get; } =
    [
        new MercatorFillPattern { Key = EMercatorFillPattern.Horizontal, Values = _TS("Horizontal", "Horizontal", "Horizontaal") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Diagonal, Values = _TS("Diagonal", "Diagonale", "Diagonaal") },
        new MercatorFillPattern { Key = EMercatorFillPattern.DiagonalBack, Values = _TS("Diagonal, backward", "Diagonale inverse", "Diagonaal, omgekeerd") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Cross, Values = _TS("Cross", "Croisé", "Kruis") },
        new MercatorFillPattern { Key = EMercatorFillPattern.DiagonalCross, Values = _TS("Diagonal cross", "Croisé en diagonale", "Diagonaal kruis") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Bies, Values = _TS("Bias", "Biais", "Bies") },
        new MercatorFillPattern { Key = EMercatorFillPattern.BiesDouble, Values = _TS("Double bias", "Biais double", "Dubbele bies") },
        new MercatorFillPattern { Key = EMercatorFillPattern.BiesOpen, Values = _TS("Open bias", "Biais ouvert", "Open bies") },
        new MercatorFillPattern { Key = EMercatorFillPattern.BiesDoubleOpen, Values = _TS("Open double bias", "Biais double ouvert", "Open dubbele bies") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Brick, Values = _TS("Brick", "Brique", "Baksteen") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Grass, Values = _TS("Grass", "Herbe", "Gras") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Water, Values = _TS("Water", "Eau", "Water") },
        new MercatorFillPattern { Key = EMercatorFillPattern.Concrete, Values = _TS("Concrete", "Béton", "Beton") },
    ];
}

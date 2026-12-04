using System.Globalization;
using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>
/// The lineweights a shape may take, a fixed list (docs/spark_client_objects_PRD.md D13, D17): ByLayer, ByBlock and
/// Default, then the standard weights DXF allows, in hundredths of a millimetre (the key, as the drawing stores it).
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorLineweight : TransientLookupReference<int>
{
    private MercatorLineweight() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    /// <summary>The standard weights, as <c>indexedLineWeights</c> in <c>libs/mercator/cad</c> lists them.</summary>
    private static readonly int[] Standard = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

    public static IReadOnlyCollection<MercatorLineweight> Items { get; } =
    [
        new MercatorLineweight
        {
            Key = -1,
            Values = _TS("ByLayer", "ByLayer", "ByLayer"),
        },
        new MercatorLineweight
        {
            Key = -2,
            Values = _TS("ByBlock", "ByBlock", "ByBlock"),
        },
        new MercatorLineweight
        {
            Key = -3,
            Values = _TS("Default", "Par défaut", "Standaard"),
        },
        .. Standard.Select(weight => new MercatorLineweight
        {
            Key = weight,
            Values = Millimetres(weight),
        }),
    ];

    private static TranslatedString Millimetres(int hundredths)
    {
        var mm = hundredths / 100m;
        return _TS(
            mm.ToString("0.00", CultureInfo.InvariantCulture) + " mm",
            mm.ToString("0.00", CultureInfo.GetCultureInfo("fr")) + " mm",
            mm.ToString("0.00", CultureInfo.GetCultureInfo("nl")) + " mm");
    }
}

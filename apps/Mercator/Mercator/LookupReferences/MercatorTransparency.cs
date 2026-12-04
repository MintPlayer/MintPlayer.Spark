using System.Globalization;
using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>
/// The transparencies a shape may take, a fixed list (docs/spark_client_objects_PRD.md D17): ByLayer, ByBlock, then 0
/// to 90 percent, as AutoCAD offers them. The key is the value the drawing stores (-1 ByLayer, 100 ByBlock).
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorTransparency : TransientLookupReference<int>
{
    private MercatorTransparency() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorTransparency> Items { get; } =
    [
        new MercatorTransparency
        {
            Key = -1,
            Values = _TS("ByLayer", "ByLayer", "ByLayer"),
        },
        new MercatorTransparency
        {
            Key = 100,
            Values = _TS("ByBlock", "ByBlock", "ByBlock"),
        },
        .. Enumerable.Range(0, 91).Select(percent => new MercatorTransparency
        {
            Key = percent,
            Values = _TS(percent.ToString(CultureInfo.InvariantCulture)),
        }),
    ];
}

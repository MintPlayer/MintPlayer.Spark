using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>A pin's electrical type, for the electrical rules check (docs/mercator_pcb_PRD.md D13): the CAD library's <c>PcbPinType</c>, by member name.</summary>
public enum EMercatorPcbPinType
{
    Passive,
    Input,
    Output,
    Bidirectional,
    TriState,
    PowerIn,
    PowerOut,
    OpenCollector,
    OpenEmitter,
    NotConnected,
    Unspecified,
}

/// <summary>A pin's electrical type: the Electrical type dropdown of a selected pin in the properties sidebar's <c>MercatorShape</c> (§5.4 L6).</summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorPcbPinType : TransientLookupReference<EMercatorPcbPinType>
{
    private MercatorPcbPinType() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorPcbPinType> Items { get; } =
    [
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.Passive,
            Values = _TS("Passive", "Passive", "Passief"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.Input,
            Values = _TS("Input", "Entrée", "Ingang"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.Output,
            Values = _TS("Output", "Sortie", "Uitgang"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.Bidirectional,
            Values = _TS("Bidirectional", "Bidirectionnelle", "Bidirectioneel"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.TriState,
            Values = _TS("Tri-state", "Trois états", "Tri-state"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.PowerIn,
            Values = _TS("Power input", "Entrée d'alimentation", "Voedingsingang"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.PowerOut,
            Values = _TS("Power output", "Sortie d'alimentation", "Voedingsuitgang"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.OpenCollector,
            Values = _TS("Open collector", "Collecteur ouvert", "Open collector"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.OpenEmitter,
            Values = _TS("Open emitter", "Émetteur ouvert", "Open emitter"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.NotConnected,
            Values = _TS("Not connected", "Non connectée", "Niet verbonden"),
        },
        new MercatorPcbPinType
        {
            Key = EMercatorPcbPinType.Unspecified,
            Values = _TS("Unspecified", "Non spécifiée", "Niet opgegeven"),
        },
    ];
}

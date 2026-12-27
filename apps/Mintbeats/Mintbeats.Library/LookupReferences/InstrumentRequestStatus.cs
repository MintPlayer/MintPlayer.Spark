using MintPlayer.Spark.Abstractions;

namespace Mintbeats.LookupReferences;

/// <summary>What became of a request for an instrument (docs/mintbeats_PRD.md D62).</summary>
public enum EInstrumentRequestStatus
{
    Requested = 0,
    Added = 1,
    Refused = 2,
}

public sealed class InstrumentRequestStatus : TransientLookupReference<EInstrumentRequestStatus>
{
    private InstrumentRequestStatus() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<InstrumentRequestStatus> Items { get; } =
    [
        new InstrumentRequestStatus
        {
            Key = EInstrumentRequestStatus.Requested,
            Values = _TS("Requested", "Demandé", "Aangevraagd"),
        },
        new InstrumentRequestStatus
        {
            Key = EInstrumentRequestStatus.Added,
            Values = _TS("Added", "Ajouté", "Toegevoegd"),
        },
        new InstrumentRequestStatus
        {
            Key = EInstrumentRequestStatus.Refused,
            Values = _TS("Refused", "Refusé", "Geweigerd"),
        },
    ];
}

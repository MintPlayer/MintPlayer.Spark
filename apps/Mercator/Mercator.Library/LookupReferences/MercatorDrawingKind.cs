using MintPlayer.Spark.Abstractions;

namespace Mercator.LookupReferences;

/// <summary>What a stored drawing is (docs/mercator_styles_symbols_PRD.md D23).</summary>
public enum EMercatorDrawingKind
{
    /// <summary>
    /// A survey or a plan. The zero value on purpose: a drawing stored before the kind existed reads as a drawing, and
    /// the stored data needs no migration (D18).
    /// </summary>
    Drawing,

    /// <summary>A library of symbols, line styles and fill patterns: one layer per item (D2, D3).</summary>
    StyleDrawing,

    // The PCB kinds (docs/mercator_pcb_PRD.md D1, D6), appended so the stored values keep their meaning. My drawings lists
    // none of them; each has its own list under PCB, its own quota (D24) and its own right (D25).

    /// <summary>A PCB design: its schematic sheets and its board in one document (docs/mercator_pcb_PRD.md D4).</summary>
    PcbDesign,

    /// <summary>A schematic symbol of the user's PCB parts (docs/mercator_pcb_PRD.md D6).</summary>
    PcbSymbol,

    /// <summary>A footprint of the user's PCB parts (docs/mercator_pcb_PRD.md D6).</summary>
    PcbFootprint,
}

/// <summary>
/// The kind of a <c>Drawing</c>, a fixed list: the column the drawing list filters by, and the choice "New style drawing"
/// makes (D23). A style drawing counts against the quota as any drawing does (D29 of the main PRD).
/// </summary>
/// <remarks>No registration: <c>LookupReferenceDiscoveryService</c> scans loaded assemblies by base type.</remarks>
public sealed class MercatorDrawingKind : TransientLookupReference<EMercatorDrawingKind>
{
    private MercatorDrawingKind() { }

    public override ELookupDisplayType DisplayType => ELookupDisplayType.Dropdown;

    public static IReadOnlyCollection<MercatorDrawingKind> Items { get; } =
    [
        new MercatorDrawingKind
        {
            Key = EMercatorDrawingKind.Drawing,
            Values = _TS("Drawing", "Dessin", "Tekening"),
        },
        new MercatorDrawingKind
        {
            Key = EMercatorDrawingKind.StyleDrawing,
            Values = _TS("Style drawing", "Dessin de styles", "Stijltekening"),
        },
        new MercatorDrawingKind
        {
            Key = EMercatorDrawingKind.PcbDesign,
            Values = _TS("PCB design", "Conception PCB", "PCB-ontwerp"),
        },
        new MercatorDrawingKind
        {
            Key = EMercatorDrawingKind.PcbSymbol,
            Values = _TS("Schematic symbol", "Symbole schématique", "Schemasymbool"),
        },
        new MercatorDrawingKind
        {
            Key = EMercatorDrawingKind.PcbFootprint,
            Values = _TS("Footprint", "Empreinte", "Footprint"),
        },
    ];
}

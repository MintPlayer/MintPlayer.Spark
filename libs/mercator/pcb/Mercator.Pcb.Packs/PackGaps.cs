using System.Text.RegularExpressions;

namespace Mercator.Pcb.Packs;

/// <summary>A family and size, of the footprint wizard's or a common connector's, that no built-in footprint's name covers.</summary>
internal sealed record PackGap(string Family, string Size, string Pattern);

/// <summary>
/// The gap list (docs/mercator_pcb_PRD.md §5.4 L5, L9, S8): which of the wizard's families and common sizes, and which common
/// manufacturer connectors, neither pack covers.
/// A probe is a pattern on footprint names, in KiCad's naming (<c>R_0603_1608Metric</c>, <c>SOIC-8_3.9x4.9mm_P1.27mm</c>) or
/// IPC-7351's (<c>RESC1608X55</c>, <c>SOIC127P600X175-8</c>); a probe that matches no footprint of either pack is a gap. Names are a
/// proxy: L9 checks each gap, and each hit is only as good as the library's naming.
/// </summary>
internal static class PackGaps
{
    private static readonly (string Imperial, string Metric)[] SmallChips =
    [
        ("0201", "0603"), ("0402", "1005"), ("0603", "1608"), ("0805", "2012"), ("1206", "3216"), ("1210", "3225"),
    ];

    // Resistors, inductors and LEDs also come in the resistor's large cases, 2010 and 2512.
    private static readonly (string Imperial, string Metric)[] ResistorChips = [.. SmallChips, ("2010", "5025"), ("2512", "6332")];

    // A ceramic capacitor's large cases are its own: 2010 and 2512 are resistor cases, in which no capacitor was found (L9:
    // neither pack, nor Kyocera's land patterns per MLCC case, nor the case lists of Knowles and the Passive Components Blog).
    // KiCad's metric names are kept: 2220 is 5750 there.
    private static readonly (string Imperial, string Metric)[] CapacitorChips =
        [.. SmallChips, ("1808", "4520"), ("1812", "4532"), ("1825", "4564"), ("2220", "5750"), ("2225", "5664")];

    private static readonly (string Kicad, string Ipc, (string Imperial, string Metric)[] Sizes)[] ChipKinds =
    [
        ("R", "RESC", ResistorChips), ("C", "CAPC", CapacitorChips), ("L", "INDC", ResistorChips), ("LED", "LEDC", ResistorChips),
    ];

    public static void Find(IReadOnlyList<SourcedLibrary> libraries, PackReport report)
    {
        var names = libraries.SelectMany(library => library.Library.footprints).Select(footprint => footprint.name).ToList();
        foreach (var (family, size, pattern) in Probes())
        {
            var regex = new Regex(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            if (!names.Exists(regex.IsMatch))
                report.Gaps.Add(new PackGap(family, size, pattern));
        }
    }

    private static IEnumerable<(string Family, string Size, string Pattern)> Probes()
    {
        foreach (var (kicad, ipc, sizes) in ChipKinds)
        {
            foreach (var (imperial, metric) in sizes)
                yield return ($"chip {kicad}", imperial, $"^({kicad}_{imperial}_{metric}Metric|{ipc}{metric}X)");
        }

        yield return ("SOD", "123", "SOD-?123");
        yield return ("SOD", "323", "SOD-?323");
        yield return ("SOT-23", "3 pins", "^SOT-23(-3)?(_|$)");
        yield return ("SOT-23", "5 pins", "^SOT-23-5");
        yield return ("SOT-23", "6 pins", "^SOT-23-6");
        yield return ("SOT-223", "3 pins and tab", "^SOT-223");
        foreach (var pins in new[] { 8, 14, 16 })
            yield return ("SOIC", $"{pins} pins", $"^(SOIC-{pins}_|SOIC127P\\d+X\\d+-{pins})");
        foreach (var pins in new[] { 16, 20, 28 })
            yield return ("SSOP", $"{pins} pins", $"^(SSOP-{pins}_|SOP65P\\d+X\\d+-{pins})");
        foreach (var pins in new[] { 8, 14, 16, 20 })
            yield return ("TSSOP", $"{pins} pins", $"^(TSSOP-{pins}_|SOP65P640X\\d+-{pins})");
        foreach (var pins in new[] { 32, 44, 48, 64, 100 })
            yield return ("QFP", $"{pins} pins", $"^([LT]QFP-{pins}_|QFP\\d+P\\d+X\\d+X\\d+-{pins})");
        foreach (var pins in new[] { 16, 20, 24, 32 })
            yield return ("QFN with an exposed pad", $"{pins} pins", $"^(QFN-{pins}-1EP_|QFN\\d+P\\d+X\\d+X\\d+-{pins + 1})");
        foreach (var pins in new[] { 8, 14, 16, 28 })
            yield return ("DIP", $"{pins} pins", $"^(DIP-{pins}_|DIP\\d+W\\d+P\\d+L\\d+H\\d+Q{pins})");
        foreach (var pins in new[] { 4, 8 })
            yield return ("SIP", $"{pins} pins", $"^SIP-?{pins}(_|$)");
        foreach (var pins in new[] { 2, 3, 4, 5, 6, 8, 10 })
            yield return ("pin header 1×N, 2.54 mm", $"1×{pins}", $"^PinHeader_1x{pins:00}_P2\\.54mm_Vertical$");
        foreach (var pins in new[] { 3, 5, 10, 20 })
            yield return ("pin header 2×N, 2.54 mm", $"2×{pins}", $"^PinHeader_2x{pins:00}_P2\\.54mm_Vertical$");
        yield return ("pin header 1×N, 1.27 mm", "1×5", "^PinHeader_1x05_P1\\.27mm_Vertical$");
        yield return ("pin header 2×N, 1.27 mm", "2×5", "^PinHeader_2x05_P1\\.27mm_Vertical");
        yield return ("TO-92", "inline", "^TO-92(_Inline)?(_|$)");
        yield return ("TO-220", "vertical", "^TO-220-3_Vertical");
        foreach (var pitch in new[] { "3.50", "5.00" })
        {
            foreach (var pins in new[] { 2, 3, 4 })
                yield return ($"screw terminal, {pitch} mm", $"{pins} pins", $"^TerminalBlock.*_1x{pins:00}_P{pitch.Replace(".", "\\.")}mm");
        }

        // The manufacturer-specific connectors (D7: after the standard families), by family, in KiCad's naming.
        yield return ("connector, JST PH", "2.00 mm", "^JST_PH_");
        yield return ("connector, JST XH", "2.50 mm", "^JST_XH_");
        yield return ("connector, JST SH", "1.00 mm", "^JST_SH_");
        yield return ("connector, JST GH", "1.25 mm", "^JST_GH_");
        yield return ("connector, Molex PicoBlade", "1.25 mm", "^Molex_PicoBlade_");
        yield return ("connector, Molex Micro-Fit 3.0", "3.00 mm", "^Molex_Micro-Fit_3\\.0_");
        yield return ("connector, Molex KK 254", "2.54 mm", "^Molex_KK-254_");
        yield return ("connector, IDC box header", "2×5, 2.54 mm", "^IDC-Header_2x05_P2\\.54mm");
        yield return ("connector, USB", "Type-C receptacle", "^USB_C_Receptacle");
        yield return ("connector, USB", "Micro-B", "^USB_Micro-B");
        yield return ("connector, USB", "Type-A", "^USB_A_");
        yield return ("connector, RJ45", "8P8C", "^RJ45");
        yield return ("connector, DC barrel jack", "any", "^BarrelJack");
        yield return ("connector, audio jack", "3.5 mm", "^Jack_3\\.5mm");
        yield return ("connector, microSD socket", "any", "micro_?SD");
        yield return ("connector, SMA", "any", "^SMA_");
    }
}

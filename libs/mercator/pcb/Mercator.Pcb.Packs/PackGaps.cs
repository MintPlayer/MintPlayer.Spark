using System.Text.RegularExpressions;

namespace Mercator.Pcb.Packs;

/// <summary>A family and size of the footprint wizard that no built-in footprint's name covers.</summary>
internal sealed record PackGap(string Family, string Size, string Pattern);

/// <summary>
/// The gap list (docs/mercator_pcb_PRD.md §5.4 L5, L9, S8): which of the wizard's families and common sizes neither pack covers.
/// A probe is a pattern on footprint names, in KiCad's naming (<c>R_0603_1608Metric</c>, <c>SOIC-8_3.9x4.9mm_P1.27mm</c>) or
/// IPC-7351's (<c>RESC1608X55</c>, <c>SOIC127P600X175-8</c>); a probe that matches no footprint of either pack is a gap. Names are a
/// proxy: L9 checks each gap, and each hit is only as good as the library's naming.
/// </summary>
internal static class PackGaps
{
    private static readonly (string Imperial, string Metric)[] ChipSizes =
    [
        ("0201", "0603"), ("0402", "1005"), ("0603", "1608"), ("0805", "2012"),
        ("1206", "3216"), ("1210", "3225"), ("2010", "5025"), ("2512", "6332"),
    ];

    private static readonly (string Kicad, string Ipc)[] ChipKinds = [("R", "RESC"), ("C", "CAPC"), ("L", "INDC"), ("LED", "LEDC")];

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
        foreach (var (kicad, ipc) in ChipKinds)
        {
            foreach (var (imperial, metric) in ChipSizes)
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
    }
}

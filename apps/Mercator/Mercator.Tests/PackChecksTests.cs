using Mercator.Pcb;
using Mercator.Pcb.Packs;

namespace Mercator.Tests;

/// <summary>
/// The pack build's package check (docs/mercator_pcb_followups_PRD.md D30, #904): the parser runs over every footprint name, and the
/// build fails on an imperial/metric conflict or a key two families make. The names are KiCad's and LibrePCB's own (names only).
/// </summary>
public sealed class PackChecksTests
{
    private static SourcedLibrary Library(string source, params string[] footprints)
    {
        var library = new PackLibrary { source = source, name = source == "kicad" ? "Resistor_SMD" : "LibrePCB Base" };
        foreach (var name in footprints)
            library.footprints.Add(new PackFootprint { name = name });
        return new SourcedLibrary(new PackConversion { library = library }, "");
    }

    [Fact]
    public void Names_of_the_standard_families_pass_and_are_counted()
    {
        var report = new PackReport();
        var problems = PackChecks.CheckPackages(
            [
                Library("kicad", "R_0805_2012Metric", "C_01005_0402Metric", "C_0402_1005Metric", "SOIC-8_3.9x4.9mm_P1.27mm", "MountingHole_2.7mm_M2.5_DIN965"),
                Library("librepcb", "RESC2012 (0805)_Density Level B (median protrusion)", "SOIC127P600X175-8_Density Level B (median protrusion)", "LOGO"),
            ],
            report);

        problems.Should().BeEmpty();
        report.Packages.Should().ContainSingle().Which.Should().Be(new PackageCoverage(8, 6, 4));
    }

    [Fact]
    public void The_metric_0402_is_the_imperial_01005_and_never_the_imperial_0402()
    {
        PackagenameModule.parsePackage("kicad", "C_01005_0402Metric").key.Should().Be("chip:01005");
        PackagenameModule.parsePackage("kicad", "C_0402_1005Metric").key.Should().Be("chip:0402");
        PackagenameModule.parsePackage("librepcb", "CAPC0402 (01005)_Density Level A (max protrusion)").key.Should().Be("chip:01005");
    }

    [Fact]
    public void A_name_whose_imperial_and_metric_sizes_disagree_fails_the_check()
    {
        var problems = PackChecks.CheckPackages(
        [
            Library("kicad", "R_0402_0402Metric"),
            Library("librepcb", "RESC0402 (0402)_Density Level B (median protrusion)"),
        ]);

        problems.Should().HaveCount(2);
        problems[0].Should().Contain("R_0402_0402Metric");
        problems[1].Should().Contain("RESC0402 (0402)");
    }

    [Fact]
    public void A_name_it_cannot_read_has_no_key_and_is_no_problem()
    {
        PackChecks.CheckPackages([Library("kicad", "R_Array_Convex_4x0402", "SOT-23W", "TO-220F-3_Horizontal_TabDown")]).Should().BeEmpty();
        PackagenameModule.parsePackage("kicad", "SOT-23W").key.Should().Be("");
        PackagenameModule.parsePackage("other", "R_0805_2012Metric").key.Should().Be("");
    }
}

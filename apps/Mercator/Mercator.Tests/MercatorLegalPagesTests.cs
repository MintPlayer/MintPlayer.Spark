using System.Text.RegularExpressions;
using Mercator.Legal;
using Microsoft.Extensions.Configuration;
using MintPlayer.Spark.Legal;

namespace Mercator.Tests;

/// <summary>Mercator's privacy policy, terms and About page (docs/mercator_PRD.md §5.27).</summary>
public partial class MercatorLegalPagesTests
{
    private static readonly SparkLegalOptions Legal = new()
    {
        OperatorName = "Operator",
        ContactEmail = "privacy@example.com",
        HostingProvider = "A host",
    };

    private static readonly MercatorLegalPages.Facts Facts = new(["Microsoft", "Google"], 100, 500L * 1024 * 1024);

    [GeneratedRegex(@"\{[a-z-]+\}")]
    private static partial Regex Placeholder();

    public static TheoryData<string> Languages() => [.. MercatorLegalPages.Languages];

    [Theory]
    [MemberData(nameof(Languages))]
    public void Every_page_fills_every_placeholder_in_every_language(string language)
    {
        foreach (var html in new[]
        {
            MercatorLegalPages.RenderPrivacy(language, Legal, Facts),
            MercatorLegalPages.RenderTerms(language, Legal, Facts),
            MercatorLegalPages.RenderAbout(language, Legal),
            MercatorLegalPages.RenderLicenses(language, Legal, null, null, PcbFiles),
        })
        {
            Placeholder().Matches(html).Select(m => m.Value).Should().BeEmpty();
            html.Should().Contain($"<html lang=\"{language}\">");
            html.Should().NotContain("data-to-be-completed");
            html.Should().NotContain("<script");
            html.Should().Contain("<a href=\"/privacy\">").And.Contain("<a href=\"/terms\">").And.Contain("<a href=\"/about\">")
                .And.Contain("<a href=\"/licenses\">");
        }
    }

    [Fact]
    public void The_pages_state_the_configured_facts()
    {
        var privacy = MercatorLegalPages.RenderPrivacy("en", Legal, Facts);
        privacy.Should().Contain("Microsoft or Google");
        privacy.Should().Contain("<a href=\"mailto:privacy@example.com\">");
        privacy.Should().Contain("hosted by A host");

        MercatorLegalPages.RenderTerms("nl", Legal, Facts).Should().Contain("tot 100 tekeningen en 500 MB");
        MercatorLegalPages.RenderAbout("fr", Legal).Should().NotContain("creativecommons.org");
        MercatorLegalPages.RenderLicenses("fr", Legal, null, null).Should().Contain("<a href=\"https://creativecommons.org/licenses/by/4.0/\">CC BY 4.0</a>");

        // Only the providers that have a client id are named, as only they are offered.
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Spark:Auth:Providers:GitHub:ClientId"] = "id",
            ["Spark:Auth:Providers:Google:ClientId"] = "",
        }).Build();
        MercatorLegalPages.ConfiguredSignInProviders(configuration).Should().BeEquivalentTo(["GitHub"]);
    }

    [Fact]
    public void The_licenses_page_lists_the_framework_then_the_packages_and_says_when_a_list_is_missing()
    {
        var server = new[] { new SparkLicensedPackage("Some.Package", "1.2.3", "MIT", null, null, "https://example.com/p", "© Someone") };
        var browser = new[] { new SparkLicensedPackage("earcut", null, "ISC", "Permission to use", null, null, null) };

        var with = MercatorLegalPages.RenderLicenses("en", Legal, server, browser);
        with.Should().Contain("ASP.NET Core").And.Contain("Some.Package").And.Contain("1.2.3").And.Contain("earcut");
        with.Should().Contain("<a href=\"https://spdx.org/licenses/ISC.html\">ISC</a>");
        with.Should().Contain("<details>");
        with.Should().NotContain("comes with a published build");

        var without = MercatorLegalPages.RenderLicenses("en", Legal, null, null);
        without.Should().Contain("comes with a published build");
    }

    // Two of KiCad's libraries from one repository, and one of LibrePCB's, as the packs' index lists them (docs/mercator_pcb_PRD.md §5.4 L5).
    private static readonly Services.PcbPackIndex.PackFile[] PcbFiles =
    [
        new("kicad", "Device", "CC-BY-SA-4.0", "10.0.9", "kicad/Device.json.gz", 600, "https://gitlab.com/kicad/libraries/kicad-symbols"),
        new("kicad", "4xxx", "CC-BY-SA-4.0", "10.0.9", "kicad/4xxx.json.gz", 214, "https://gitlab.com/kicad/libraries/kicad-symbols"),
        new("librepcb", "LibrePCB Base", "CC0-1.0", "0123abc", "librepcb/LibrePCB_Base.json.gz", 300, "https://github.com/LibrePCB-Libraries/LibrePCB_Base.lplib"),
    ];

    // D8: KiCad's pack is labelled CC-BY-SA 4.0 in About and credited, with LibrePCB's, on the licences page.
    [Fact]
    public void The_pcb_libraries_are_credited_one_line_per_repository_under_an_anchor_the_parts_page_links_to()
    {
        var html = MercatorLegalPages.RenderLicenses("en", Legal, null, null, PcbFiles);
        html.Should().Contain("<h2 id=\"pcb-libraries\">PCB part libraries</h2>");
        html.Should().Contain("<strong>KiCad · kicad-symbols</strong> 10.0.9").And.Contain("<a href=\"https://spdx.org/licenses/CC-BY-SA-4.0.html\">CC-BY-SA-4.0</a>");
        html.Should().Contain("<strong>LibrePCB · LibrePCB Base</strong> 0123abc").And.Contain("<a href=\"https://spdx.org/licenses/CC0-1.0.html\">CC0-1.0</a>");
        // KiCad's 3D models are a repository of their own, at the footprints' tag (#876).
        html.Should().Contain("<strong>KiCad · kicad-packages3D</strong> 10.0.9");
        Regex.Count(html, "KiCad · ").Should().Be(2);
        html.Should().Contain("<a href=\"https://www.kicad.org/libraries/license/\">KiCad Libraries Exception</a>");

        // A build without the packs credits none, and says nothing of them.
        MercatorLegalPages.RenderLicenses("en", Legal, null, null).Should().NotContain("pcb-libraries");
        MercatorLegalPages.RenderAbout("nl", Legal).Should().Contain("CC-BY-SA 4.0 met de KiCad-bibliotheekuitzondering");
    }

    [Fact]
    public void Version_3_names_the_pictures_PDFs_fonts_and_pen_tables_a_user_adds()
    {
        // docs/mercator_annotation_plotting_PRD.md §11: since Stage 4 a picture or PDF is kept as it was sent.
        var privacy = MercatorLegalPages.RenderPrivacy("en", Legal, Facts);
        privacy.Should().NotContain("Your original file itself is not kept");
        privacy.Should().Contain("The drawing file itself (DWG, DXF or Pythagoras) is not kept");
        privacy.Should().Contain("The pictures and PDFs you place in a drawing").And.Contain("not been opened for 30 days");
        privacy.Should().Contain("pen tables (CTB, STB)").And.Contain("the list of your fonts and pen tables");
        privacy.Should().Contain("the shapes you copied");

        var terms = MercatorLegalPages.RenderTerms("en", Legal, Facts);
        terms.Should().Contain("allow it to be embedded in the PDFs you make");
        terms.Should().Contain("500 MB of data (the drawings, their snapshots, their pictures and PDFs, and your fonts and pen tables together)");
    }

    [Fact]
    public void Missing_operator_details_show_as_to_be_completed()
    {
        MercatorLegalPages.RenderPrivacy("nl", new SparkLegalOptions(), Facts).Should().Contain("[nog in te vullen]");
    }
}

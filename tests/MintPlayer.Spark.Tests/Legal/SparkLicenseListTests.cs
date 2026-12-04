using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Legal;

namespace MintPlayer.Spark.Tests.Legal;

/// <summary>The readers of the server's and the browser's licence lists, and the package list's rendering (docs/mercator_PRD.md §5.54).</summary>
public class SparkLicenseListTests
{
    [Fact]
    public void The_servers_list_is_read_line_by_line_with_its_licence_files()
    {
        var text = "Alpha\t1.0.0\tMIT\t\thttps://a.example/license\thttps://a.example\tCopyright A\n"
                 + "Beta\t2.0.0\t\tBeta.2.0.0.txt\t\t\t\r\n"
                 + "\n";

        var packages = SparkLicenseList.ParseServerPackages(text, file => file == "Beta.2.0.0.txt" ? "The Beta licence" : null);

        packages.Should().HaveCount(2);
        packages[0].Should().Be(new SparkLicensedPackage("Alpha", "1.0.0", "MIT", null, "https://a.example/license", "https://a.example", "Copyright A"));
        packages[1].License.Should().BeNull();
        packages[1].LicenseText.Should().Be("The Beta licence");
        packages[1].Copyright.Should().BeNull();
    }

    [Fact]
    public void Angulars_list_is_split_on_lines_of_eighty_dashes()
    {
        var line = new string('-', 80);
        var text = $"{line}\nPackage: @angular/core\nLicense: \"MIT\"\n\nThe MIT License\n\n-- not a separator --\n{line}\r\nPackage: earcut\r\nLicense: \"ISC\"\r\n\r\nISC text\r\n{line}\nPackage: bare\n";

        var packages = SparkLicenseList.ParseAngularPackages(text);

        packages.Select(p => p.Name).Should().Equal("@angular/core", "earcut", "bare");
        packages[0].License.Should().Be("MIT");
        packages[0].LicenseText.Should().Be("The MIT License\n\n-- not a separator --");
        packages[1].License.Should().Be("ISC");
        packages[1].LicenseText.Should().Be("ISC text");
        packages[2].License.Should().BeNull();
        packages[2].LicenseText.Should().BeNull();
    }

    [Fact]
    public void A_missing_file_is_no_list()
    {
        var missing = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        SparkLicenseList.ReadServerPackages(missing).Should().BeNull();
        SparkLicenseList.ReadAngularPackages(Path.Combine(missing, "3rdpartylicenses.txt")).Should().BeNull();
    }

    [Fact]
    public void The_package_list_links_the_licence_and_encodes_everything()
    {
        var page = new SparkLegalPage("en", new SparkLegalOptions());
        page.Begin(TranslatedString.Create("T", "T", "T"), "App", "1", "2026-01-01");
        page.Packages(
        [
            new SparkLicensedPackage("<b>x</b>", "1.0", "MIT OR Apache-2.0", "text <script>", null, "https://p.example", "© Me"),
            new SparkLicensedPackage("evil", null, null, null, "javascript:alert(1)", "javascript:alert(1)", null),
        ]);
        var html = page.End();

        html.Should().Contain("<a href=\"https://spdx.org/licenses/MIT.html\">MIT</a> OR <a href=\"https://spdx.org/licenses/Apache-2.0.html\">Apache-2.0</a>");
        html.Should().Contain("&lt;b&gt;x&lt;/b&gt;").And.NotContain("<b>x</b>");
        html.Should().Contain("<details>").And.Contain("text &lt;script&gt;").And.NotContain("<script");
        html.Should().Contain("<a href=\"https://p.example/\">Project</a>");
        html.Should().NotContain("javascript:");
    }
}

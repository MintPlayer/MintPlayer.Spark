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
        })
        {
            Placeholder().Matches(html).Select(m => m.Value).Should().BeEmpty();
            html.Should().Contain($"<html lang=\"{language}\">");
            html.Should().NotContain("data-to-be-completed");
            html.Should().NotContain("<script");
            html.Should().Contain("<a href=\"/privacy\">").And.Contain("<a href=\"/terms\">").And.Contain("<a href=\"/about\">");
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
        MercatorLegalPages.RenderAbout("fr", Legal).Should().Contain("<a href=\"https://creativecommons.org/licenses/by/4.0/\">CC BY 4.0</a>");

        // Only the providers that have a client id are named, as only they are offered.
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Spark:Auth:Providers:GitHub:ClientId"] = "id",
            ["Spark:Auth:Providers:Google:ClientId"] = "",
        }).Build();
        MercatorLegalPages.ConfiguredSignInProviders(configuration).Should().BeEquivalentTo(["GitHub"]);
    }

    [Fact]
    public void Missing_operator_details_show_as_to_be_completed()
    {
        MercatorLegalPages.RenderPrivacy("nl", new SparkLegalOptions(), Facts).Should().Contain("[nog in te vullen]");
    }
}

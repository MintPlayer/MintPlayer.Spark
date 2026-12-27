using System.Text.RegularExpressions;
using Mintbeats.Legal;
using Mintbeats.Services;
using Microsoft.Extensions.Configuration;
using MintPlayer.Spark.Legal;

namespace Mintbeats.Tests;

/// <summary>Mintbeats's privacy policy, terms and About page (docs/mintbeats_PRD.md D54).</summary>
public partial class LegalPagesTests
{
    private static readonly SparkLegalOptions Legal = new()
    {
        OperatorName = "Operator",
        ContactEmail = "privacy@example.com",
        HostingProvider = "A host",
    };

    [GeneratedRegex(@"\{[a-z-]+\}")]
    private static partial Regex Placeholder();

    public static TheoryData<string, bool> Cases()
    {
        var cases = new TheoryData<string, bool>();
        foreach (var language in MintbeatsLegalPages.Languages)
        {
            cases.Add(language, false);
            cases.Add(language, true);
        }
        return cases;
    }

    /// <summary>With everything a server can offer switched on, or with none of it.</summary>
    private static MintbeatsLegalPages.Facts FactsWith(bool everything)
        => new(everything ? ["Microsoft", "GitHub", "Google"] : [], 200, 100L * 1024 * 1024, 200L * 1024 * 1024, GalleryOpen: everything);

    [Theory]
    [MemberData(nameof(Cases))]
    public void Every_page_fills_every_placeholder_in_every_language(string language, bool everything)
    {
        foreach (var html in new[]
        {
            MintbeatsLegalPages.RenderPrivacy(language, Legal, FactsWith(everything)),
            MintbeatsLegalPages.RenderTerms(language, Legal, FactsWith(everything)),
            MintbeatsLegalPages.RenderAbout(language, Legal),
        })
        {
            Placeholder().Matches(html).Select(m => m.Value).Should().BeEmpty();
            html.Should().Contain($"<html lang=\"{language}\">");
            html.Should().NotContain("data-to-be-completed");
            html.Should().NotContain("<script");
            html.Should().Contain("<a href=\"/privacy\">").And.Contain("<a href=\"/terms\">").And.Contain("<a href=\"/about\">").And.Contain("<a href=\"/credits\">");
        }
    }

    [Fact]
    public void The_gallery_and_the_sign_in_providers_are_named_only_when_the_server_offers_them()
    {
        var without = MintbeatsLegalPages.RenderPrivacy("en", Legal, FactsWith(false));
        without.Should().NotContain("The gallery").And.NotContain("sign-in provider");
        MintbeatsLegalPages.RenderTerms("en", Legal, FactsWith(false)).Should().NotContain("The gallery");

        var with = MintbeatsLegalPages.RenderPrivacy("en", Legal, FactsWith(true));
        with.Should().Contain("The gallery").And.Contain("Microsoft, GitHub or Google");
        MintbeatsLegalPages.RenderTerms("en", Legal, FactsWith(true)).Should().Contain("The gallery");
    }

    [Fact]
    public void The_facts_come_from_the_servers_settings()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Spark:Auth:Providers:GitHub:ClientId"] = "id",
            ["Spark:Auth:Providers:Google:ClientId"] = "",
            ["Mintbeats:Gallery:Enabled"] = "true",
        }).Build();
        var facts = MintbeatsLegalPages.FactsOf(new MintbeatsQuotas { MaxSongs = 7, MaxStorageBytes = 3 * 1024 * 1024, MaxAudioBytes = 5 * 1024 * 1024 }, configuration);
        facts.SignInProviders.Should().BeEquivalentTo(["GitHub"]);
        facts.GalleryOpen.Should().BeTrue();
        MintbeatsLegalPages.RenderTerms("nl", Legal, facts).Should().Contain("tot 7 nummers, 3 MB aan muziek en 5 MB aan opnames");
        MintbeatsLegalPages.RenderPrivacy("en", Legal, facts).Should().Contain("When you sign in with GitHub:");

        MintbeatsLegalPages.FactsOf(new MintbeatsQuotas(), new ConfigurationBuilder().Build()).GalleryOpen.Should().BeFalse();
    }

    [Fact]
    public void Missing_operator_details_show_as_to_be_completed()
        => MintbeatsLegalPages.RenderPrivacy("nl", new SparkLegalOptions(), FactsWith(false)).Should().Contain("[nog in te vullen]");
}

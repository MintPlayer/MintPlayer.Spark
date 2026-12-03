using Microsoft.AspNetCore.Http;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Legal;

namespace MintPlayer.Spark.Tests.Legal;

/// <summary>The legal pages' writer (docs/mercator_PRD.md §5.27, after SeoTester's D47).</summary>
public class SparkLegalPageTests
{
    private static readonly string[] Languages = ["en", "fr", "nl"];

    private static HttpRequest Request(string? query = null, string? cookie = null, string? acceptLanguage = null)
    {
        var context = new DefaultHttpContext();
        if (query is not null) context.Request.QueryString = new QueryString(query);
        if (cookie is not null) context.Request.Headers.Cookie = $"spark-lang={cookie}";
        if (acceptLanguage is not null) context.Request.Headers.AcceptLanguage = acceptLanguage;
        return context.Request;
    }

    [Fact]
    public void The_language_is_the_urls_then_the_cookies_then_the_browsers_then_the_first()
    {
        SparkLegalPage.LanguageFor(Request("?lang=nl", "fr", "en"), Languages).Should().Be("nl");
        SparkLegalPage.LanguageFor(Request(cookie: "fr", acceptLanguage: "nl"), Languages).Should().Be("fr");
        SparkLegalPage.LanguageFor(Request(acceptLanguage: "de-DE, nl-BE;q=0.8, en;q=0.5"), Languages).Should().Be("nl");
        SparkLegalPage.LanguageFor(Request(acceptLanguage: "de"), Languages).Should().Be("en");
        // A language the page does not have is ignored, wherever it comes from.
        SparkLegalPage.LanguageFor(Request("?lang=de", "es", "fr"), Languages).Should().Be("fr");
    }

    [Fact]
    public void Texts_are_encoded_and_their_placeholders_filled()
    {
        var legal = new SparkLegalOptions
        {
            OperatorName = "Jane & Co",
            ContactEmail = "privacy@example.com",
            HostingProvider = "A host",
            EnterpriseNumber = "0123.456.789",
        };
        var html = new SparkLegalPage("nl", legal)
            .Link("terms", "/terms", TranslatedString.Create("terms", "conditions", "voorwaarden"))
            .Value("app", "<App>")
            .Begin(TranslatedString.Create("Privacy", "Confidentialité", "Privacy"), "Mercator", "1", "2026-12-03")
            .P(TranslatedString.Create("x", "x", "Door {who} <b> ({mail}), gehost bij {host}; zie {terms} van {app}, {court}."))
            .End();

        html.Should().Contain("<html lang=\"nl\">");
        html.Should().Contain("Versie 1 · van kracht sinds 2026-12-03");
        html.Should().Contain("Door Jane &amp; Co, ondernemingsnummer 0123.456.789 &lt;b&gt; (<a href=\"mailto:privacy@example.com\">privacy@example.com</a>)");
        html.Should().Contain("gehost bij A host; zie <a href=\"/terms\">voorwaarden</a> van &lt;App&gt;, de bevoegde Belgische rechtbanken.");
        html.Should().NotContain("<script");
    }

    [Fact]
    public void A_missing_value_shows_as_to_be_completed_in_the_pages_language()
    {
        var empty = new SparkLegalOptions();
        empty.Missing().Should().BeEquivalentTo(["Spark:Legal:OperatorName", "Spark:Legal:ContactEmail", "Spark:Legal:HostingProvider"]);

        var fr = new SparkLegalPage("fr", empty).P(TranslatedString.Create("{who} {mail}", "{who} {mail} {court}")).End();
        fr.Should().Contain("<mark data-to-be-completed>[à compléter]</mark> <mark data-to-be-completed>[à compléter]</mark> les tribunaux belges compétents");

        // A language without built-in phrases reads them in English.
        var de = new SparkLegalPage("de", empty).P(TranslatedString.Create("{host}")).End();
        de.Should().Contain("[to be completed]");
    }
}

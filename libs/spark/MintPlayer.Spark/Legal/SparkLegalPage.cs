using System.Text;
using System.Text.Encodings.Web;
using System.Text.Unicode;
using Microsoft.AspNetCore.Http;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Prerendering;

namespace MintPlayer.Spark.Legal;

/// <summary>
/// Writes one server-rendered legal page (a privacy policy, terms, an About page) in one language: no script, a small
/// stylesheet, the version and effective date under the title (<c>docs/mercator_PRD.md</c> §5.27, after SeoTester's D47).
/// <para>
/// The texts are <see cref="TranslatedString"/>s. Each is HTML-encoded, then its placeholders are filled:
/// </para>
/// <list type="bullet">
/// <item><c>{who}</c>: the operator, with the address and enterprise number when configured;</item>
/// <item><c>{mail}</c>: the contact address as a mailto link;</item>
/// <item><c>{host}</c>: the hosting provider;</item>
/// <item><c>{court}</c>: the competent courts;</item>
/// <item>the page's own, from <see cref="Value"/> (text) and <see cref="Link"/> (a link).</item>
/// </list>
/// <para>
/// A required value that is not configured shows as "[to be completed]" in the page's language. English, French and Dutch
/// are built in; another language reads the built-in phrases in English.
/// </para>
/// </summary>
/// <remarks>⚠️ The texts an application writes are its own; a draft written from the code is not legal advice.</remarks>
public sealed class SparkLegalPage
{
    private static readonly Dictionary<string, Phrases> Built = new(StringComparer.OrdinalIgnoreCase)
    {
        ["en"] = new("[to be completed]", "the competent Belgian courts", "Version {0} · Effective {1}", "enterprise number"),
        ["fr"] = new("[à compléter]", "les tribunaux belges compétents", "Version {0} · en vigueur depuis le {1}", "numéro d'entreprise"),
        ["nl"] = new("[nog in te vullen]", "de bevoegde Belgische rechtbanken", "Versie {0} · van kracht sinds {1}", "ondernemingsnummer"),
    };

    private sealed record Phrases(string Marker, string Court, string Version, string EnterpriseNumber);

    private readonly StringBuilder sb = new();
    private readonly Dictionary<string, string> values = new(StringComparer.Ordinal);
    private readonly SparkLegalOptions legal;
    private readonly Phrases phrases;

    /// <param name="language">The page's language, from <see cref="LanguageFor"/>.</param>
    /// <param name="legal">The operator's identity.</param>
    public SparkLegalPage(string language, SparkLegalOptions legal)
    {
        Language = language;
        this.legal = legal;
        phrases = Built.TryGetValue(language, out var own) ? own : Built["en"];
    }

    /// <summary>The page's language.</summary>
    public string Language { get; }

    /// <summary>
    /// The page's language for <paramref name="request"/>, among <paramref name="languages"/> (the first is the default):
    /// the URL's <c>?lang</c>, then Spark's <c>spark-lang</c> cookie, then the browser's <c>Accept-Language</c>.
    /// </summary>
    public static string LanguageFor(HttpRequest request, IReadOnlyList<string> languages)
    {
        if (SparkPrerenderingService.ResolveLanguage(request.HttpContext, languages) is { } chosen)
            return chosen;
        var preferred = request.GetTypedHeaders().AcceptLanguage
            .OrderByDescending(l => l.Quality ?? 1)
            .Select(l => l.Value.ToString().Split('-')[0])
            .Select(code => languages.FirstOrDefault(l => string.Equals(l, code, StringComparison.OrdinalIgnoreCase)))
            .FirstOrDefault(l => l is not null);
        return preferred ?? languages[0];
    }

    /// <summary>Fills <c>{<paramref name="name"/>}</c> with <paramref name="text"/>, encoded.</summary>
    public SparkLegalPage Value(string name, string text)
    {
        values[name] = E(text);
        return this;
    }

    /// <summary>Fills <c>{<paramref name="name"/>}</c> with a link to <paramref name="href"/>, its text in the page's language.</summary>
    public SparkLegalPage Link(string name, string href, TranslatedString text)
    {
        values[name] = $"<a href=\"{E(href)}\">{E(text.GetValue(Language))}</a>";
        return this;
    }

    /// <summary>Opens the document: its head and stylesheet, the title and the version line.</summary>
    public SparkLegalPage Begin(TranslatedString title, string application, string version, string effectiveDate)
    {
        var heading = title.GetValue(Language);
        sb.Append("<!doctype html>\n<html lang=\"").Append(E(Language)).Append("\">\n<head>\n<meta charset=\"utf-8\">\n")
          .Append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta name=\"color-scheme\" content=\"light dark\">\n")
          .Append("<title>").Append(E($"{heading} · {application}")).Append("</title>\n")
          .Append("<style>body{font-family:system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.55}")
          .Append("h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:1.75rem}nav{display:flex;flex-wrap:wrap;gap:.25rem 1rem}</style>\n")
          .Append("</head>\n<body>\n<main>\n")
          .Append("<h1>").Append(E(heading)).Append("</h1>\n<p><small data-version>")
          .Append(E(string.Format(phrases.Version, version, effectiveDate))).Append("</small></p>\n");
        return this;
    }

    public SparkLegalPage H2(TranslatedString text)
    {
        sb.Append("<h2>").Append(E(text.GetValue(Language))).Append("</h2>\n");
        return this;
    }

    public SparkLegalPage P(TranslatedString text)
    {
        sb.Append("<p>").Append(Fill(text)).Append("</p>\n");
        return this;
    }

    public SparkLegalPage List(params TranslatedString[] items)
    {
        sb.Append("<ul>\n");
        foreach (var item in items)
            sb.Append("<li>").Append(Fill(item)).Append("</li>\n");
        sb.Append("</ul>\n");
        return this;
    }

    /// <summary>A line of links, such as the other legal pages and the way back to the application.</summary>
    public SparkLegalPage Nav(params TranslatedString[] items)
    {
        sb.Append("<nav>");
        foreach (var item in items)
            sb.Append("<span>").Append(Fill(item)).Append("</span>");
        sb.Append("</nav>\n");
        return this;
    }

    /// <summary>Closes the document and returns it.</summary>
    public string End() => sb.Append("</main>\n</body>\n</html>\n").ToString();

    /// <summary>
    /// A rendered page as the response: HTML, cached for five minutes (the texts change only with a deploy), varying with
    /// where its language came from.
    /// </summary>
    public static IResult Result(HttpContext httpContext, string html)
    {
        httpContext.Response.Headers.CacheControl = "public, max-age=300";
        httpContext.Response.Headers.Append("Vary", "Accept-Language, Cookie");
        return Results.Content(html, "text/html; charset=utf-8", Encoding.UTF8);
    }

    private string Fill(TranslatedString text)
    {
        var html = E(text.GetValue(Language))
            .Replace("{who}", Operator())
            .Replace("{mail}", string.IsNullOrWhiteSpace(legal.ContactEmail)
                ? Marker()
                : $"<a href=\"mailto:{E(legal.ContactEmail)}\">{E(legal.ContactEmail)}</a>")
            .Replace("{host}", ValueOrMarker(legal.HostingProvider))
            .Replace("{court}", E(string.IsNullOrWhiteSpace(legal.Court) ? phrases.Court : legal.Court));
        foreach (var (name, value) in values)
            html = html.Replace("{" + name + "}", value);
        return html;
    }

    /// <summary>
    /// The operator's name, then its address and enterprise number only when configured: GDPR art. 13(1)(a) asks for an
    /// identity and contact details (the e-mail), not a postal address. The name stays required.
    /// </summary>
    private string Operator()
    {
        var who = new StringBuilder(ValueOrMarker(legal.OperatorName));
        if (!string.IsNullOrWhiteSpace(legal.Address))
            who.Append(", ").Append(E(legal.Address));
        if (!string.IsNullOrWhiteSpace(legal.EnterpriseNumber))
            who.Append(", ").Append(E(phrases.EnterpriseNumber)).Append(' ').Append(E(legal.EnterpriseNumber));
        return who.ToString();
    }

    private string ValueOrMarker(string? value) => string.IsNullOrWhiteSpace(value) ? Marker() : E(value);

    private string Marker() => "<mark data-to-be-completed>" + E(phrases.Marker) + "</mark>";

    /// <summary>
    /// Escapes markup only. Not <c>WebUtility.HtmlEncode</c>, which also writes every non-ASCII letter as an entity
    /// (<c>à</c> as <c>&amp;#224;</c>): the page is UTF-8, and French and Dutch texts would bloat.
    /// </summary>
    private static readonly HtmlEncoder Encoder = HtmlEncoder.Create(UnicodeRanges.All);

    private static string E(string text) => Encoder.Encode(text);
}

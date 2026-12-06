using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.Spark;
using Raven.Client.Documents.Smuggler;
using SeoTester.Entities;
using SeoTester.LookupReferences;
using SeoTester.PageSpeed;
using SeoTester.Settings;
using SeoTester.Tests._Infrastructure;
using static SeoTester.Tests._Infrastructure.SeoApi;

namespace SeoTester.Tests.Rendering;

/// <summary>
/// SeoTester keeps facts about a page, never its text or markup (<c>docs/seo_analyzer_PRD.md</c> §12, "Untrusted content:
/// proof tests"); the one thing of the page's own markup it keeps is element selectors, with the page's latest result
/// (owner decision 2026-10-12, after spike S7). After a whole audit (crawl, render in Chromium, PageSpeed, aggregate) of a
/// site whose pages carry a unique marker only in their bodies (text, a script, a comment, an attribute, and text a script
/// writes), a full export of the database (documents, revisions, attachments, counters, compare-exchange, expired and
/// artificial documents included) holds the marker nowhere. A second marker is the id of an element a check flags: it may
/// appear only as a stored selector, and does (the control). Red when the crawl keeps the body text on the
/// <see cref="PageResult"/>, or an element's markup instead of its selector.
/// </summary>
[Collection(RenderHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class CrawledContentTests(RenderHostFixture host)
{
    [Fact]
    public async Task No_text_or_markup_of_a_crawled_and_rendered_page_is_stored_only_selectors()
    {
        var marker = "body-marker-" + Guid.NewGuid().ToString("N");
        var idMarker = "anchor-marker-" + Guid.NewGuid().ToString("N");
        var h = FakeSite.NewHost();
        var o = "https://" + h;
        // Two headings fail seo.single-h1, whose evidence names both: the first by its id, the selector's one way to carry it.
        string Body(string title, params string[] links) => FakeSite.Page(title, links).Replace("<body>", $$"""
            <body data-note="{{marker}}"><!-- {{marker}} --><p>Body text {{marker}} for the crawler only.</p>
            <h1 id="{{idMarker}}">First heading</h1><h1>Second heading</h1>
            <script>var hidden = '{{marker}}-script'; document.addEventListener('DOMContentLoaded', () => { const p = document.createElement('p'); p.textContent = 'Rendered {{marker}}'; document.body.appendChild(p); });</script>
            """);
        host.Web.Page(o + "/robots.txt", "User-agent: *\nAllow: /\n");
        host.Web.Html(o + "/", Body("Home of the marker shop", "/about", "/contact"));
        host.Web.Html(o + "/about", Body("About the marker shop", "/"));
        host.Web.Html(o + "/contact", Body("Contact the marker shop", "/"));
        FakeSite.Registries(host.Web);
        var options = host.Factory.Services.GetRequiredService<IOptions<PageSpeedOptions>>().Value;
        host.Web.Pages[PageSpeedClient.RequestUrl(options, new Uri(o + "/")).AbsoluteUri] = new FakeResponse(HttpStatusCode.OK,
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Data", "Fixtures", "psi_mintplayer_mobile_perf.json")), ContentType: "application/json");
        var site = await SeedSiteAsync(host, Acme, hostName: h);
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        var (status, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Max);
        status.Should().Be(HttpStatusCode.OK, raw);
        var runId = body.GetProperty("result").GetProperty("runId").GetString()!;

        var run = await FakeSite.FinishedAsync(host.Store, runId, TimeSpan.FromMinutes(3));

        run.Status.Should().Be(AuditRunStatus.Completed, run.Error);
        var home = (await LoadDocumentAsync<PageResult>(host, PageResult.IdFor(site.Id.Value, o + "/")))!;
        home.Title.Should().Be("Home of the marker shop", "the page was crawled, its extracted fields kept (the control)");
        host.Web.RequestsTo(h).Should().Contain(r => r.UserAgent != null && r.UserAgent.Contains("Chrome/"), "the pages were rendered too");

        // The selectors the site's page results keep: the id marker reached one (the control for the allowance below).
        var selectors = new HashSet<string>(StringComparer.Ordinal);
        using (var session = host.Store.OpenSession())
        {
            foreach (var page in await session.StartingWithAsync<PageResult>(PageResult.PrefixFor(site.Id.Value)))
                foreach (var finding in page.Findings)
                    selectors.UnionWith(finding.Selectors ?? []);
        }
        selectors.Should().Contain("#" + idMarker, "the flagged heading is named by its id, as a selector");

        var export = await ExportAsync();
        var text = Encoding.UTF8.GetString(export);
        text.Should().Contain(runId, "the export holds this run (the control)");
        var at = export.AsSpan().IndexOf(Encoding.UTF8.GetBytes(marker));
        at.Should().Be(-1, at < 0 ? "" : "found in: " + Encoding.UTF8.GetString(export, Math.Max(0, at - 600), Math.Min(800, export.Length - Math.Max(0, at - 600))));

        // The id marker is allowed as a whole stored selector and nowhere else: with every selector string taken out, none is left.
        foreach (var selector in selectors)
            text = text.Replace("\"" + selector.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"", "\"\"", StringComparison.Ordinal);
        var left = text.IndexOf(idMarker, StringComparison.Ordinal);
        left.Should().Be(-1, left < 0 ? "" : "found outside a selector: " + text.Substring(Math.Max(0, left - 600), Math.Min(800, text.Length - Math.Max(0, left - 600))));
    }

    /// <summary>
    /// Everything the store keeps. On RavenDB, the whole database as the smuggler exports it, decompressed: documents,
    /// revisions, attachments, counters, compare-exchange, expired and artificial documents. On another store, every row
    /// of every stored type, as JSON (#756 M6).
    /// </summary>
    private Task<byte[]> ExportAsync() => host.DatabaseProvider == "RavenDB" ? SmugglerExportAsync() : StoredRowsAsync();

    private async Task<byte[]> StoredRowsAsync()
    {
        using var bytes = new MemoryStream();
        var write = typeof(CrawledContentTests).GetMethod(nameof(WriteRowsAsync), BindingFlags.NonPublic | BindingFlags.Static)!;
        foreach (var type in host.Factory.Services.GetRequiredService<ISparkStoredTypes>().Types)
        {
            // A session per type: one stream is one request, and there are more stored types than a session's 30.
            using var session = host.Store.OpenSession();
            await (Task)write.MakeGenericMethod(type).Invoke(null, [session, bytes])!;
        }
        return bytes.ToArray();
    }

    /// <summary>Unescaped as far as JSON allows, so a stored selector reads as the selector itself.</summary>
    private static readonly JsonSerializerOptions RowJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        ReferenceHandler = ReferenceHandler.IgnoreCycles,
    };

    private static async Task WriteRowsAsync<T>(ISparkSession session, Stream output) where T : class
    {
        await foreach (var row in session.StreamAsync(session.Query<T>()))
        {
            await JsonSerializer.SerializeAsync(output, row.Document, RowJson);
            output.WriteByte((byte)'\n');
        }
    }

    private async Task<byte[]> SmugglerExportAsync()
    {
        var file = Path.Combine(Path.GetTempPath(), $"seo-export-{Guid.NewGuid():N}.ravendbdump");
        try
        {
            var operation = await host.Store.AsRavenStore().Smuggler.ExportAsync(new DatabaseSmugglerExportOptions
            {
                CompressionAlgorithm = ExportCompressionAlgorithm.Gzip,
                IncludeExpired = true,
                IncludeArtificial = true,
                IncludeArchived = true,
            }, file);
            await operation.WaitForCompletionAsync(TimeSpan.FromMinutes(2));
            await using var gzip = new GZipStream(File.OpenRead(file), CompressionMode.Decompress);
            using var bytes = new MemoryStream();
            await gzip.CopyToAsync(bytes);
            return bytes.ToArray();
        }
        finally
        {
            File.Delete(file);
        }
    }
}

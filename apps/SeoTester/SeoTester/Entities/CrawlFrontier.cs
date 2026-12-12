using MintPlayer.Spark.Abstractions;
using SeoTester.Checks;
using SeoTester.Crawling;

namespace SeoTester.Entities;

/// <summary>
/// The state of one run's crawl between batches (<c>docs/seo_analyzer_PRD.md</c> §4.2, §4.3): the URLs still to
/// fetch, the visited set, the robots.txt rules, the site-level findings of the probe and the counters. It is the
/// checkpoint of the page batches: a batch reads it, and its pages, the advanced frontier and the next message commit
/// together, so a batch that dies is simply done again. <c>@expires</c> 2 days; deleted when the run finishes.
/// Not a persistent object: only the pipeline reads it.
/// </summary>
[IdKind(SparkIdKind.Natural)]
public partial class CrawlFrontier : IExpiring
{
    public Id<CrawlFrontier> Id { get; set; }
    public string RunId { get; set; } = string.Empty;
    public string Origin { get; set; } = string.Empty;
    public string Host { get; set; } = string.Empty;

    /// <summary>URLs to fetch, in order (breadth first: the home page's links before deeper ones).</summary>
    public List<FrontierEntry> Pending { get; set; } = [];

    /// <summary><see cref="CrawlUrl.Hash"/> of every URL queued or fetched.</summary>
    public HashSet<string> Seen { get; set; } = [];

    /// <summary><see cref="CrawlUrl.Hash"/> of every URL some crawled page links to.</summary>
    public HashSet<string> Linked { get; set; } = [];

    /// <summary>
    /// <see cref="CrawlUrl.Hash"/> of every page this run stored. A site keeps one result per page (<see cref="PageResult.OwnerOf"/>),
    /// so the run's pages are these, read by the site's prefix: a page an earlier scan left is not the run's, and one a
    /// concurrent scan of the same site fetched again after it still is (<c>RunPipeline.LoadRunPagesAsync</c>).
    /// </summary>
    public HashSet<string> Stored { get; set; } = [];

    /// <summary>The sitemap's same-site URLs the crawl kept (at most the page limit), for the orphan check.</summary>
    public List<string> SitemapUrls { get; set; } = [];

    /// <summary>The robots.txt rules that apply to the crawler (RFC 9309).</summary>
    public List<RobotsRule> RobotsRules { get; set; } = [];
    public double? CrawlDelaySeconds { get; set; }

    /// <summary>The batch the next <c>PageBatchMessage</c> must carry: an older one is a duplicate delivery.</summary>
    public int NextBatch { get; set; }

    public int Fetched { get; set; }
    public long Bytes { get; set; }
    public int Errors { get; set; }

    /// <summary>When the last request to the host started (politeness spans batches).</summary>
    public DateTime? LastRequestAtUtc { get; set; }

    /// <summary>Links to other sites, checked with HEAD at the end (verified sites only).</summary>
    public List<FrontierEntry> External { get; set; } = [];

    /// <summary>What the external links answered; null until they were checked (or when the run may not check them).</summary>
    public List<ExternalLinkResult>? ExternalResults { get; set; }

    /// <summary>The probe's site-level findings, scored by the aggregate.</summary>
    public List<StoredFinding> SiteFindings { get; set; } = [];

    /// <summary>
    /// The render and PageSpeed findings of the sampled pages, with their URLs, scored by the aggregate. They are on the pages
    /// too, but a page holds only its latest result: a concurrent scan's fetch of it would take this run's findings with it.
    /// </summary>
    public List<StoredFinding> SampledFindings { get; set; } = [];

    /// <summary>Why the crawl stopped before the frontier was empty (page limit, wall time, the server asked to back off).</summary>
    public string? StopReason { get; set; }

    public DateTime? ExpiresAtUtc { get; set; }

    /// <summary>
    /// What every id starts with: its collection, as a relational store requires of a natural id (#756 M9). The ids
    /// written before were the run's id plus <c>/frontier</c>; <c>M_202612061800_NaturalIdsUnderTheirCollection</c> moved them.
    /// </summary>
    public const string IdPrefix = "CrawlFrontiers/";

    public static string IdFor(string runId) => $"{IdPrefix}{runId}/frontier";

    public RobotsTxt Robots() => RobotsTxt.FromRules(RobotsRules, CrawlDelaySeconds);
}

/// <param name="Depth">Clicks from the home page; -1 when the URL came from the sitemap only.</param>
/// <param name="Retries">How often the server already answered this URL with 429/503 and a Retry-After.</param>
public sealed record FrontierEntry(string Url, int Depth, string? Referrer, bool FromSitemap, int Retries = 0);

/// <summary>A <see cref="CheckFinding"/> as stored on the frontier.</summary>
public sealed record StoredFinding(string CheckId, string Status, string? Detail, string? Url = null)
{
    public static StoredFinding From(CheckFinding finding, string? url = null) => new(finding.CheckId, finding.Status.ToString(), finding.DetailJson, url);

    public CheckFinding ToFinding() => new(CheckId, Enum.TryParse<Scoring.CheckStatus>(Status, out var status) ? status : Scoring.CheckStatus.Error, CheckFinding.ParseDetail(Detail));
}

/// <summary>
/// A cached answer of a third-party lookup (RDAP, the IANA bootstrap, hstspreload.org): §4.2, natural ids
/// <c>LookupCaches/{kind}/{key}</c>, expiring after the kind's lifetime (1–7 days). Not a persistent object.
/// </summary>
[IdKind(SparkIdKind.Natural)]
public partial class LookupCache : IExpiring
{
    public Id<LookupCache> Id { get; set; }
    public string Kind { get; set; } = string.Empty;
    public string Key { get; set; } = string.Empty;

    /// <summary>The answer (JSON as received, capped), or null for "nothing there" (a 404).</summary>
    public string? Value { get; set; }
    public int Status { get; set; }
    public DateTime FetchedAtUtc { get; set; }
    public DateTime? ExpiresAtUtc { get; set; }

    public static string IdFor(string kind, string key) => $"LookupCaches/{kind}/{key.ToLowerInvariant()}";
}

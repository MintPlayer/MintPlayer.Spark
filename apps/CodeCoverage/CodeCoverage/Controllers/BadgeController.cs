using CodeCoverage.Forge;
using CodeCoverage.Badges;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using MintPlayer.AspNetCore.SpaServices.Xsrf;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace CodeCoverage.Controllers;

/// <summary>
/// README badges. Public repos render unauthenticated; private repos require
/// the repo's badge token — a capability that grants ONLY this SVG, never
/// report data. Wrong/missing token renders "unknown" (never 404: a 404 would
/// confirm the repo exists).
/// </summary>
/// <remarks>
/// <c>[SkipXsrfToken]</c> keeps the badge out of the XSRF mint (#452) without taking it out of the
/// pipeline. The "badges" rate limiter still runs; <c>.ShortCircuit()</c> would bypass it. A badge
/// is an <c>&lt;img&gt;</c> fetched through camo and has no use for a CSRF token. Minting one would
/// also add a per-user <c>Set-Cookie</c>, and the mint forces <c>public, max-age=300</c> to
/// <c>private</c> on any such response, so camo would stop caching the badge.
/// </remarks>
[ApiController]
[AllowAnonymous]
[EnableRateLimiting("badges")]
[SkipXsrfToken]
public partial class BadgeController : ControllerBase
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IRepositoryResolver repositories;
    [Inject] private readonly IConfiguration configuration;

    /// <summary>
    /// Default-branch coverage from the denormalized Repository.LatestCoverage;
    /// ?branch= and ?pr= read the newest covered commit of that branch or pull
    /// request instead.
    /// <para>
    /// ?pr= wins when both selectors are given — it is the more specific of the
    /// two, and erroring instead would leak that the combination was even
    /// understood for a repository the caller cannot see.
    /// </para>
    /// </summary>
    [HttpGet("badge/{provider}/{owner}/{name}.svg")]
    [ResponseCache(Duration = 300, Location = ResponseCacheLocation.Any)]
    public async Task<IActionResult> Get(
        string provider, string owner, string name,
        [FromQuery] string? token, [FromQuery] string? branch, [FromQuery] int? pr, [FromQuery] string? sig,
        CancellationToken cancellationToken)
    {
        // Resolved rather than queried, so a badge embedded in a README keeps rendering after the
        // repository is renamed or transferred. No redirect is issued even when the name is a stale
        // one: this response is an image, and a 301 through GitHub's camo proxy buys nothing.
        // ⚠️ An unrecognised forge takes the same path as an unknown repository — it must NOT
        // 404. This endpoint's never-404 rule exists so a badge URL cannot be used to probe which
        // repositories exist, and a 404 here would reintroduce exactly that oracle for forges.
        // ⚠️ MayView is the resolver's visibility, not a check after it (#453): a private repository
        // the caller holds no capability for must resolve exactly like a missing one — same steps,
        // same GitHub lookup — or response time says it exists.
        var repository = ForgeProviders.TryParse(provider, out var forge)
            ? (await repositories.ResolveAsync(forge, owner, name, r => MayView(r, token, pr, sig), cancellationToken)).Repository
            : null;

        double? percent = null;
        var partial = false;
        if (repository is not null)
        {
            CoverageSummary? summary;
            // ⚠️ The two selectors differ on fork-contributed commits, deliberately and
            // asymmetrically. A pull-request badge SHOULD serve them — a fork's coverage on its own
            // pull request is what the fork-upload path exists to produce, and the number is only
            // ever read next to that pull request. A branch badge must NOT: branch badges are
            // embedded in READMEs as a statement about the repository, and the branch a fork's head
            // happens to be called (very often `main`) is not this repository's branch of that name.
            if (pr is not null)
                (summary, partial) = await LoadSelectorCoverage(repository, c => c.PullRequestNumber == pr, cancellationToken);
            else if (!string.IsNullOrEmpty(branch))
                (summary, partial) = await LoadSelectorCoverage(repository, c => c.Branch == branch && c.ContributedFromFork != true, cancellationToken);
            else
                summary = repository.LatestCoverage;

            if (summary is { LinesCoverable: > 0 })
                percent = summary.LinesCovered * 100.0 / summary.LinesCoverable;
        }

        // The header depends only on the REQUEST (was a capability presented?),
        // never on whether the repo exists — a private-vs-public split keyed on
        // the repo would be the existence oracle the never-404 rule prevents.
        var presentedCapability = !string.IsNullOrEmpty(token) || !string.IsNullOrEmpty(sig);
        Response.Headers.CacheControl = presentedCapability
            ? "private, max-age=300"
            : "public, max-age=300";

        var svg = BadgeRenderer.Coverage(percent, partial);

        // Weak ETag over the rendered bytes: as branch/PR variants multiply,
        // camo revalidates each distinct URL every 300s (measured), and a 304
        // is far cheaper than re-rendering against the 600/min per-IP window.
        var etag = $"W/\"{Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(svg)))[..16]}\"";
        Response.Headers.ETag = etag;
        if (Request.Headers.IfNoneMatch.Contains(etag))
            return StatusCode(StatusCodes.Status304NotModified);

        return Content(svg, "image/svg+xml; charset=utf-8");
    }

    /// <summary>
    /// Newest covered commit matching <paramref name="selector"/>, preferring a
    /// Complete assembly and falling back to any coverage flagged as partial.
    /// <para>
    /// The two-query shape is the fix for the asymmetry this endpoint shipped
    /// with: the repository badge is promoted only from a Complete assembly
    /// (CommitAssembler.Promote), so filtering merely on HasCoverage let
    /// ?branch= report a subset's total as if it were the whole, disagreeing
    /// with the unparameterised badge for the very same branch.
    /// </para>
    /// </summary>
    private async Task<(CoverageSummary? Summary, bool Partial)> LoadSelectorCoverage(
        Repository repository,
        System.Linq.Expressions.Expression<Func<Indexes.VCommit, bool>> selector,
        CancellationToken cancellationToken)
    {
        var complete = await QueryNewest(repository, selector, c => c.CompleteCoverage, cancellationToken);
        if (complete?.Coverage is not null) return (complete.Coverage, false);

        var any = await QueryNewest(repository, selector, c => c.HasCoverage, cancellationToken);
        return (any?.Coverage, any?.Coverage is not null);
    }

    private async Task<Commit?> QueryNewest(
        Repository repository,
        System.Linq.Expressions.Expression<Func<Indexes.VCommit, bool>> selector,
        System.Linq.Expressions.Expression<Func<Indexes.VCommit, bool>> coverage,
        CancellationToken cancellationToken)
    {
        var newest = await session.FirstOrDefaultAsync(session.Query<Indexes.VCommit, Indexes.Commits_ByRepository>()
            .Where(c => c.Repository == repository.Id.Value)
            .Where(selector)
            .Where(coverage)
            .OrderByDescending(c => c.Date), cancellationToken);
        // A view yields rows: the commit is its document (#756 M8i).
        return newest?.Id is { } id ? await session.LoadAsync<Commit>(id, cancellationToken) : null;
    }

    /// <summary>
    /// Public repos are always viewable. A private repo needs either the repo's
    /// badge token, or — for a ?pr= badge only — a signature scoped to exactly
    /// that (repository, pull request).
    /// <para>
    /// The signature exists so the bot can put a working badge in a PR comment
    /// without publishing BadgeToken, which is manager-only today and is a
    /// repo-wide credential with no expiry whose rotation breaks every README.
    /// </para>
    /// </summary>
    private bool MayView(Repository repository, string? token, int? pr, string? sig)
    {
        if (!repository.IsPrivate) return true;
        if (!string.IsNullOrEmpty(token) && FixedTimeEquals(repository.BadgeToken, token)) return true;
        if (pr is not null && !string.IsNullOrEmpty(sig))
            return BadgePrSignature.Verify(configuration, repository.GitHubId, pr.Value, sig);
        return false;
    }

    private static bool FixedTimeEquals(string? expected, string? presented)
    {
        if (string.IsNullOrEmpty(expected) || string.IsNullOrEmpty(presented)) return false;
        // Constant-time compare: the badge token is a credential, however narrow.
        var a = System.Text.Encoding.UTF8.GetBytes(expected);
        var b = System.Text.Encoding.UTF8.GetBytes(presented);
        return a.Length == b.Length
            && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(a, b);
    }
}

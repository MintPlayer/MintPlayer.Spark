using System.Net;
using SeoTester.Entities;
using SeoTester.Messaging;
using SeoTester.Settings;
using SeoTester.Tests._Infrastructure;
using static SeoTester.Tests._Infrastructure.SeoApi;

namespace SeoTester.Tests.Audits;

/// <summary>
/// StartAudit / StartFullCrawl (<c>docs/seo_analyzer_PRD.md</c> §4.3, §6, D11, D14, D17, D18, D37): the run, its
/// limits and scoring snapshot, the first pipeline message, the cool-down across users, joining, quotas and the gates.
/// The quotas are counted per user across the shared host, so each test that spends one uses a quota of its own by
/// raising the limit or by using a user the others do not.
/// </summary>
[Collection(SeoTesterHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class StartAuditTests(SeoTesterHostFixture host)
{
    [Fact]
    public async Task Starting_an_audit_creates_the_run_with_its_limits_and_snapshot_and_enqueues_the_probe_in_one_commit()
    {
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        var site = await SeedSiteAsync(host, Acme);

        var (status, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Max);

        status.Should().Be(HttpStatusCode.OK, raw);
        var runId = body.GetProperty("result").GetProperty("runId").GetString()!;
        body.GetProperty("result").GetProperty("joined").GetBoolean().Should().BeFalse();
        var run = (await LoadDocumentAsync<AuditRun>(host, runId))!;
        // Ids ignoring case: a relational store reads a reference back in its canonical lower case (#536 D7), RavenDB as written.
        run.ShouldSatisfy(r => SameId(r.SiteId, site.Id.Value) && SameId(r.OrganizationId, Acme) && r.Origin == site.Origin && r.Status is "Queued" or "Running"
            && SameId(r.StartedBy, Max) && !r.IsVerified && !r.DeepCrawl && r.MaxPages == 100 && r.WallTimeMinutes == 10 && r.ConnectionsPerHost == 1
            && !r.IntrusiveProbes);
        run.Participants.Select(p => p.ToLowerInvariant()).Should().Equal(Max.ToLowerInvariant());
        run.ScoringSnapshot.Should().NotBeNull();
        run.ScoringSnapshot!.Checks.Count.Should().BeGreaterThan(80, "every enabled catalogue entry");
        run.ScoringVersion.Should().Be(run.ScoringSnapshot.ComputeVersion());

        (await LoadDocumentAsync<TargetCooldown>(host, TargetCooldown.IdFor(site.Host)))!.ExpiresAtUtc!.Value.Should().BeCloseTo(DateTime.UtcNow.AddHours(6), TimeSpan.FromMinutes(5));
        (await QueuedProbesAsync()).Should().Contain(runId, "the first stage's message is in the outbox with the run");
        (await LogAsync(site.Id.Value)).Should().Contain(e => e.Kind == AuditLogKinds.AuditStarted && e.RunId == runId && e.UserId == Max
            && e.ExpiresAtUtc > DateTime.UtcNow.AddDays(360));
    }

    [Fact]
    public async Task A_second_member_joins_the_running_audit_instead_of_starting_another()
    {
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        var site = await SeedSiteAsync(host, Acme);
        var first = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Max);
        var runId = first.Body.GetProperty("result").GetProperty("runId").GetString()!;

        var (status, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Ann);

        status.Should().Be(HttpStatusCode.OK, raw);
        body.GetProperty("result").GetProperty("joined").GetBoolean().Should().BeTrue();
        body.GetProperty("result").GetProperty("runId").GetString().Should().Be(runId);
        (await LoadDocumentAsync<AuditRun>(host, runId))!.Participants.Should().Equal(Max, Ann);
        (await LogAsync(site.Id.Value)).Should().Contain(e => e.Kind == AuditLogKinds.AuditJoined && e.UserId == Ann);
    }

    /// <summary>D17: the cool-down holds the target across all users; Globex does not join Acme's run (D18: members only).</summary>
    [Fact]
    public async Task Another_organization_neither_joins_nor_starts_while_an_unverified_target_cools_down()
    {
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        var acmeSite = await SeedSiteAsync(host, Acme);
        var globexSite = await SeedSiteAsync(host, Globex, hostName: acmeSite.Host);
        (await ActionAsync(host, SiteTypeId, "Site", "StartAudit", acmeSite.Id.Value, Max)).Status.Should().Be(HttpStatusCode.OK);

        var (status, _, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", globexSite.Id.Value, Bob);

        status.Should().Be(HttpStatusCode.TooManyRequests, raw);
        raw.Should().Contain("audited recently");
        (await LogAsync(globexSite.Id.Value)).Should().Contain(e => e.Kind == AuditLogKinds.CoolDownRefused && e.UserId == Bob);
    }

    /// <summary>
    /// M11: a started (or joined) audit opens its run page (a navigate client operation to the run), and a refusal is
    /// in the caller's language with <c>retryAfterSeconds</c>, which the SPA turns into "try again in …".
    /// </summary>
    [Fact]
    public async Task A_start_opens_the_run_and_a_refusal_speaks_the_callers_language_with_the_wait()
    {
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        var acmeSite = await SeedSiteAsync(host, Acme);
        var globexSite = await SeedSiteAsync(host, Globex, hostName: acmeSite.Host);

        var (status, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", acmeSite.Id.Value, Max);
        status.Should().Be(HttpStatusCode.OK, raw);
        var runId = body.GetProperty("result").GetProperty("runId").GetString()!;
        var navigate = body.GetProperty("operations").EnumerateArray()
            .Where(o => o.GetProperty("type").GetString() == "navigate").ToList();
        navigate.Should().ContainSingle(raw);
        navigate[0].GetProperty("id").GetString().Should().Be(runId);
        navigate[0].GetProperty("objectTypeId").GetString().Should().Be(AuditRunTypeId);

        using var client = host.CreateClient();
        var (refused, refusedBody, refusedRaw) = await SeoRequests.PostWithLanguageAsync(client, "/spark/actions/execute",
            MintPlayer.Spark.Testing.Wire.Action(SiteTypeId, "StartAudit", new { parent = new { id = globexSite.Id, objectTypeId = SiteTypeId, name = "Site" } }),
            Bob, "nl-BE");
        refused.Should().Be(HttpStatusCode.TooManyRequests, refusedRaw);
        refusedBody.GetProperty("result").GetProperty("error").GetString().Should().Contain("onlangs").And.Contain(acmeSite.Host);
        refusedBody.GetProperty("result").GetProperty("retryAfterSeconds").GetInt32().Should().BeInRange(5 * 3600, 6 * 3600);
    }

    [Fact]
    public async Task A_verified_site_has_no_cool_down_and_gets_the_verified_limits()
    {
        await SetSettingAsync(host, SeoQuotas.VerifiedAudits.Limit.Key, "-1");
        var site = await SeedSiteAsync(host, Acme, verified: true);
        await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Max);
        await CompleteRunsAsync(site.Id.Value);

        var (status, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Max);

        status.Should().Be(HttpStatusCode.OK, raw);
        var run = (await LoadDocumentAsync<AuditRun>(host, body.GetProperty("result").GetProperty("runId").GetString()!))!;
        run.ShouldSatisfy(r => r.IsVerified && r.DeepCrawl && r.MaxPages == 2000 && r.ConnectionsPerHost == 4 && r.IntrusiveProbes);
        (await LoadDocumentAsync<TargetCooldown>(host, TargetCooldown.IdFor(site.Host))).Should().BeNull();
    }

    [Fact]
    public async Task The_quota_refuses_with_429_and_the_refusal_is_logged()
    {
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "0");
        try
        {
            var site = await SeedSiteAsync(host, Acme);

            var (status, _, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Ann);

            status.Should().Be(HttpStatusCode.TooManyRequests, raw);
            (await LogAsync(site.Id.Value)).Should().Contain(e => e.Kind == AuditLogKinds.QuotaRefused);
            (await LoadDocumentAsync<TargetCooldown>(host, TargetCooldown.IdFor(site.Host))).Should().BeNull("a refused start leaves no cool-down");
        }
        finally
        {
            await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        }
    }

    [Fact]
    public async Task A_Viewer_cannot_start_and_a_full_crawl_needs_a_verified_site()
    {
        await SetSettingAsync(host, SeoQuotas.Audits.Limit.Key, "-1");
        var site = await SeedSiteAsync(host, Acme);

        (await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Vic)).Status.Should().Be(HttpStatusCode.NotFound, "Member and up (D23)");
        (await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Bob)).Status.Should().Be(HttpStatusCode.NotFound);
        (await ActionAsync(host, SiteTypeId, "Site", "StartFullCrawl", site.Id.Value, Max)).Status.Should().BeOneOf(HttpStatusCode.Forbidden, HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_full_crawl_of_a_verified_site_takes_the_weekly_allowance_and_the_safety_ceiling()
    {
        await SetSettingAsync(host, SeoQuotas.FullCrawls.Limit.Key, "-1");
        var site = await SeedSiteAsync(host, Acme, verified: true);

        var (status, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartFullCrawl", site.Id.Value, Ann);

        status.Should().Be(HttpStatusCode.OK, raw);
        var run = (await LoadDocumentAsync<AuditRun>(host, body.GetProperty("result").GetProperty("runId").GetString()!))!;
        run.ShouldSatisfy(r => r.IsFullCrawl && r.MaxPages == 20_000 && r.WallTimeMinutes == 360);
    }

    [Fact]
    public async Task With_the_deep_crawl_gate_off_a_verified_site_gets_the_unverified_limits()
    {
        await SetSettingAsync(host, SeoQuotas.VerifiedAudits.Limit.Key, "-1");
        await SetSettingAsync(host, SeoSettings.DeepCrawl.Key, "Off");
        try
        {
            var site = await SeedSiteAsync(host, Acme, verified: true);

            var (_, body, raw) = await ActionAsync(host, SiteTypeId, "Site", "StartAudit", site.Id.Value, Ann);

            var run = (await LoadDocumentAsync<AuditRun>(host, body.GetProperty("result").GetProperty("runId").GetString()!))!;
            run.ShouldSatisfy(r => r.IsVerified && !r.DeepCrawl && r.MaxPages == 100);
        }
        finally
        {
            await SetSettingAsync(host, SeoSettings.DeepCrawl.Key, null);
        }
    }

    private async Task CompleteRunsAsync(string siteId)
    {
        using var session = host.Store.OpenSession();
        foreach (var run in await session.ToListAsync(session.Query<AuditRun>(TimeSpan.FromSeconds(30)).Where(r => r.SiteId == siteId)))
            run.Status = "Completed";
        await session.SaveChangesAsync();
        await host.WaitForIndexesAsync();
    }

    private async Task<List<AuditLogEntry>> LogAsync(string siteId)
    {
        using var session = host.Store.OpenSession();
        return await session.ToListAsync(session.Query<AuditLogEntry>(TimeSpan.FromSeconds(30)).Where(e => e.SiteId == siteId));
    }

    /// <summary>The run ids of the <see cref="SiteProbeMessage"/>s in the outbox, whatever their envelope.</summary>
    private async Task<List<string>> QueuedProbesAsync()
    {
        using var session = host.Store.OpenSession();
        var messages = await session.ToListAsync(session.Query<MintPlayer.Spark.Messaging.Models.SparkMessage>(TimeSpan.FromSeconds(30)));
        return messages.Select(m => System.Text.Json.JsonSerializer.Serialize(m))
            .Where(json => json.Contains(SeoQueues.Probe, StringComparison.Ordinal))
            .SelectMany(json => System.Text.RegularExpressions.Regex.Matches(json, "(?i)auditruns/[0-9a-z-]+").Select(m => m.Value))
            .ToList();
    }

    private static bool SameId(string? stored, string expected) => string.Equals(stored, expected, StringComparison.OrdinalIgnoreCase);
}

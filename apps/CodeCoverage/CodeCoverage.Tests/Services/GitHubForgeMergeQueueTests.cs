using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.Json;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Services;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace CodeCoverage.Tests.Services;

/// <summary>
/// <see cref="GitHubForgeMergeQueue"/> over <see cref="StubGitHub"/>, replaying the responses measured live on
/// 2026-10-14 (merge-queue PRD D13–D19; the spike notes <c>spikes_live.md</c> and <c>spikes_app.md</c>). Where a
/// body below says "live", its shape (and for the merge-async envelopes, its text) is what GitHub answered the
/// spike; the rest follow docs.github.com/rest. Owner, repository and logins are neutral placeholders.
/// </summary>
public class GitHubForgeMergeQueueTests
{
    private const long InstallationId = 4242;
    private const string Head = "4a5b6c7d8e9f00112233445566778899aabbccdd";
    private const string MergeSha = "85b3ffa3488c6c6fcffb1576054a5fec946ef318";
    private const string Uuid = "d45ff22b-73cf-44a4-9eb0-cbf81c955578";
    private const string Repo = "/repos/acme/widget";

    private static readonly string AccountId = Account.DocumentId(EForgeProvider.GitHub, 77);

    private static Repository Target(bool installed = true) => new()
    {
        Id = Id<Repository>.FromTrusted(Entities.Repository.DocumentId(EForgeProvider.GitHub, 910040)),
        GitHubId = 910040, Name = "widget", FullName = "acme/widget", OwnerLogin = "acme",
        Account = installed ? AccountId : null,
    };

    private static GitHubForgeMergeQueue Queue(StubGitHub github, long? installationId = InstallationId)
    {
        var session = Substitute.For<ISparkSession>();
        session.LoadAsync<Account>(AccountId, Arg.Any<CancellationToken>())
            .Returns(new Account { GitHubId = 77, Login = "acme", InstallationId = installationId });
        return new GitHubForgeMergeQueue(github, new SingleClientHttpFactory(github.Rest), session, NullLogger<GitHubForgeMergeQueue>.Instance);
    }

    private static HttpResponseMessage WithHeader(HttpResponseMessage response, string name, string value)
    {
        response.Headers.TryAddWithoutValidation(name, value);
        return response;
    }

    private static async Task<T> Throws<T>(Func<Task> act) where T : Exception
        => (await act.Should().ThrowAsync<T>()).Which;

    // ── Roles ────────────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("""{"permission":"admin","role_name":"admin"}""", EForgeRepositoryRole.Admin)]
    [InlineData("""{"permission":"write","role_name":"maintain"}""", EForgeRepositoryRole.Maintain)]
    [InlineData("""{"permission":"write","role_name":"write"}""", EForgeRepositoryRole.Write)]
    [InlineData("""{"permission":"read","role_name":"triage"}""", EForgeRepositoryRole.Triage)]
    [InlineData("""{"permission":"read","role_name":"read"}""", EForgeRepositoryRole.Read)]
    [InlineData("""{"permission":"none","role_name":"none"}""", EForgeRepositoryRole.None)]
    // A custom role carries its own name; its base permission decides.
    [InlineData("""{"permission":"write","role_name":"release-manager"}""", EForgeRepositoryRole.Write)]
    public async Task The_role_is_read_from_role_name_first(string payload, EForgeRepositoryRole expected)
    {
        var body = payload.Replace("}", ""","user":{"login":"octocat","id":1,"type":"User"}}""");
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/collaborators/octocat/permission", HttpStatusCode.OK, body);

        (await Queue(github).GetActorRoleAsync(Target(), "octocat")).Should().Be(expected);
    }

    [Fact]
    public async Task An_unknown_user_has_no_role()
    {
        var github = new StubGitHub();
        (await Queue(github).GetActorRoleAsync(Target(), "ghost")).Should().Be(EForgeRepositoryRole.None);
    }

    [Theory]
    [InlineData("a/b")]
    [InlineData("../admin")]
    [InlineData("dependabot[bot]")]
    [InlineData("")]
    public async Task A_login_github_cannot_have_is_none_without_asking(string login)
    {
        var github = new StubGitHub();
        (await Queue(github).GetActorRoleAsync(Target(), login)).Should().Be(EForgeRepositoryRole.None);
        github.Calls.Should().BeEmpty();
    }

    // ── Branch rules ─────────────────────────────────────────────────────────────────────────────

    /// <summary>The two rulesets of O9 as `GET /rules/branches/main` answered the App (live, D16).</summary>
    private const string TwoRulesets = """
        [
          {"type":"update","ruleset_source_type":"Repository","ruleset_source":"acme/widget","ruleset_id":25066850,
           "parameters":{"update_allows_fetch_and_merge":false}},
          {"type":"pull_request","ruleset_source_type":"Repository","ruleset_source":"acme/widget","ruleset_id":25066861,
           "parameters":{"required_approving_review_count":1,"dismiss_stale_reviews_on_push":true,"required_reviewers":[],
             "require_code_owner_review":false,"require_last_push_approval":true,"required_review_thread_resolution":false,
             "require_extra_approval_for_unattributed_changes":true,"allowed_merge_methods":["merge","squash","rebase"]}},
          {"type":"required_status_checks","ruleset_source_type":"Repository","ruleset_source":"acme/widget","ruleset_id":25066861,
           "parameters":{"strict_required_status_checks_policy":true,"do_not_enforce_on_create":false,"required_status_checks":[{"context":"ci"}]}}
        ]
        """;

    private static string Ruleset(long id, string name, string bypass) => $$"""
        {"id":{{id}},"name":"{{name}}","target":"branch","source_type":"Repository","source":"acme/widget",
         "enforcement":"active","current_user_can_bypass":"{{bypass}}","node_id":"RRS_lACqUmVwb3NpdG9yeQ",
         "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[] } } }
        """;

    private const string UnprotectedBranch = """
        {"name":"main","commit":{"sha":"4a5b6c7d8e9f00112233445566778899aabbccdd","url":"https://api.github.com/repos/acme/widget/commits/4a5b6c7"},
         "protected":false,"protection":{"enabled":false,"required_status_checks":{"enforcement_level":"off","contexts":[],"checks":[]}},
         "protection_url":"https://api.github.com/repos/acme/widget/branches/main/protection"}
        """;

    [Fact]
    public async Task Rulesets_merge_into_one_answer_with_each_bypass()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.OK, TwoRulesets)
            .On(HttpMethod.Get, $"{Repo}/rulesets/25066850", HttpStatusCode.OK, Ruleset(25066850, "mq-1-restrict-updates", "exempt"))
            .On(HttpMethod.Get, $"{Repo}/rulesets/25066861", HttpStatusCode.OK, Ruleset(25066861, "mq-2-reviews-checks", "never"))
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, UnprotectedBranch);

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "main");

        rules.RulesetsAvailable.Should().BeTrue();
        rules.RequiredChecks.Should().Equal(["ci"]);
        rules.RequiredApprovals.Should().Be(1);
        rules.DismissStaleReviewsOnPush.Should().BeTrue();
        rules.RequireLastPushApproval.Should().BeTrue();
        rules.RequireUpToDateBranch.Should().BeTrue();
        rules.HasNativeMergeQueue.Should().BeFalse();
        rules.ClassicProtection.Should().Be(EForgeClassicProtection.None);
        rules.Rulesets.Should().HaveCount(2);
        rules.Rulesets[0].Id.Should().Be(25066850);
        rules.Rulesets[0].Name.Should().Be("mq-1-restrict-updates");
        rules.Rulesets[0].RuleTypes.Should().Equal(["update"]);
        rules.Rulesets[0].Bypass.Should().Be(EForgeRulesetBypass.Exempt);
        rules.Rulesets[1].Bypass.Should().Be(EForgeRulesetBypass.Never);
        rules.Rulesets[1].RuleTypes.Should().Equal(["pull_request", "required_status_checks"]);
        rules.Rulesets[0].RequiredChecks.Should().BeNull();
        rules.Rulesets[1].RequiredChecks.Should().Equal([new ForgeRequiredCheck("ci")]);
        rules.RequiredCheckSources().Should().Equal([new ForgeRequiredCheckSource(new ForgeRequiredCheck("ci"), 25066861, "mq-2-reviews-checks")],
            "#714 C3: the check run names the ruleset that waits for a name");
    }

    /// <summary>
    /// #714 Dec4: a required check pinned to an App carries GitHub's <c>integration_id</c>; one rule pinned, one not, one
    /// pinned to nothing (0, which GitHub answers for "any source"), and a name two rulesets require.
    /// </summary>
    [Fact]
    public async Task A_rulesets_required_checks_carry_their_App_pins()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.OK, """
                [
                  {"type":"required_status_checks","ruleset_source_type":"Repository","ruleset_source":"acme/widget","ruleset_id":2,
                   "parameters":{"strict_required_status_checks_policy":false,"required_status_checks":[
                     {"context":"coverage/patch","integration_id":4574022},{"context":"ci"},{"context":"lint","integration_id":0},{"context":"ci"}]}},
                  {"type":"required_status_checks","ruleset_source_type":"Repository","ruleset_source":"acme/widget","ruleset_id":3,
                   "parameters":{"strict_required_status_checks_policy":false,"required_status_checks":[{"context":"ci","integration_id":15368}]}}
                ]
                """)
            .On(HttpMethod.Get, $"{Repo}/rulesets/2", HttpStatusCode.OK, Ruleset(2, "mq-2-reviews-checks", "never"))
            .On(HttpMethod.Get, $"{Repo}/rulesets/3", HttpStatusCode.OK, Ruleset(3, "mq-3-line-checks", "exempt"))
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, UnprotectedBranch);

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "main");

        rules.Rulesets[0].RequiredChecks.Should().Equal(
            [new ForgeRequiredCheck("coverage/patch", 4574022), new ForgeRequiredCheck("ci"), new ForgeRequiredCheck("lint")],
            "a name once per ruleset, and integration_id 0 is no pin");
        rules.Rulesets[1].RequiredChecks.Should().Equal([new ForgeRequiredCheck("ci", 15368)]);
        rules.RequiredCheckSources().Where(source => source.Check.Context == "ci").Select(source => source.RulesetId)
            .Should().Equal([2L, 3L], "a name two rulesets require is named twice");
    }

    /// <summary>
    /// O22, D16: people may bypass ruleset 2 (a repository role, a team, a user); only the App's own bypass matters, and
    /// <c>current_user_can_bypass</c>, read with the App's token, is exactly that. The <c>bypass_actors</c> list is never
    /// read, so a human bypass actor cannot make the queue refuse the setup. (A verification: green before and after.)
    /// </summary>
    [Fact]
    public async Task Human_bypass_actors_on_the_reviews_ruleset_leave_the_Apps_own_bypass_at_never()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.OK, TwoRulesets)
            .On(HttpMethod.Get, $"{Repo}/rulesets/25066850", HttpStatusCode.OK, Ruleset(25066850, "mq-1-restrict-updates", "exempt"))
            .On(HttpMethod.Get, $"{Repo}/rulesets/25066861", HttpStatusCode.OK, """
                {"id":25066861,"name":"mq-2-reviews-checks","target":"branch","source_type":"Repository","source":"acme/widget",
                 "enforcement":"active","current_user_can_bypass":"never",
                 "bypass_actors":[{"actor_id":5,"actor_type":"RepositoryRole","bypass_mode":"always"},
                                  {"actor_id":null,"actor_type":"OrganizationAdmin","bypass_mode":"pull_request"}],
                 "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[]}}}
                """)
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, UnprotectedBranch);

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "main");

        rules.Rulesets[1].Bypass.Should().Be(EForgeRulesetBypass.Never);
    }

    [Fact]
    public async Task A_native_merge_queue_rule_is_reported()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.OK, """
                [{"type":"merge_queue","ruleset_source_type":"Repository","ruleset_source":"acme/widget","ruleset_id":7,
                  "parameters":{"merge_method":"SQUASH","grouping_strategy":"ALLGREEN","max_entries_to_build":5}}]
                """)
            .On(HttpMethod.Get, $"{Repo}/rulesets/7", HttpStatusCode.OK, Ruleset(7, "queue", "never"))
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, UnprotectedBranch);

        (await Queue(github).GetBranchRulesAsync(Target(), "main")).HasNativeMergeQueue.Should().BeTrue();
    }

    [Fact]
    public async Task A_ruleset_that_cannot_be_read_has_an_unknown_bypass_not_never()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.OK, TwoRulesets)
            .On(HttpMethod.Get, $"{Repo}/rulesets/25066850", HttpStatusCode.OK, Ruleset(25066850, "mq-1-restrict-updates", "exempt"))
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, UnprotectedBranch);

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "main");

        rules.Rulesets[1].Bypass.Should().Be(EForgeRulesetBypass.Unknown);
    }

    /// <summary>D15: a private repository on the Free plan answers rules with 403 "Upgrade" (live, spikes_live.md S5).</summary>
    [Fact]
    public async Task A_plan_without_rulesets_reads_as_no_rules()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.Forbidden, """
                {"message":"Upgrade to GitHub Pro or make this repository public to enable this feature.","documentation_url":"https://docs.github.com/rest/repos/rules#get-rules-for-a-branch","status":"403"}
                """)
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, UnprotectedBranch);

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "main");

        rules.RulesetsAvailable.Should().BeFalse();
        rules.RequiredChecks.Should().BeEmpty();
        rules.Rulesets.Should().BeEmpty();
    }

    [Fact]
    public async Task Any_other_refusal_of_the_rules_is_an_access_failure()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", (_, _) => WithHeader(StubHttpMessageHandler.Json(HttpStatusCode.Forbidden,
                """{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}"""),
                "X-Accepted-GitHub-Permissions", "metadata=read"));

        var thrown = await Throws<ForgeAccessDeniedException>(() => Queue(github).GetBranchRulesAsync(Target(), "main"));
        thrown.RequiredPermission.Should().Be("metadata=read");
    }

    [Fact]
    public async Task Classic_protection_without_administration_gives_the_checks_only()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/main", HttpStatusCode.OK, "[]")
            .On(HttpMethod.Get, $"{Repo}/branches/main", HttpStatusCode.OK, """
                {"name":"main","protected":true,
                 "protection":{"enabled":true,"required_status_checks":{"enforcement_level":"non_admins","contexts":["build"],"checks":[{"context":"build","app_id":15368}]}}}
                """)
            .On(HttpMethod.Get, $"{Repo}/branches/main/protection", HttpStatusCode.Forbidden,
                """{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}""");

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "main");

        rules.ClassicProtection.Should().Be(EForgeClassicProtection.ChecksOnly);
        rules.RequiredChecks.Should().Equal(["build"]);
        rules.ClassicRequiredChecks.Should().Equal([new ForgeRequiredCheck("build", 15368)], "#714 Dec4: classic protection pins by app_id");
        rules.RequiredCheckSources().Should().ContainSingle().Which.RulesetId.HasValue.Should().BeFalse("classic protection is no ruleset");
    }

    [Fact]
    public async Task Readable_classic_protection_adds_its_reviews()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/release/1.x", HttpStatusCode.OK, "[]")
            .On(HttpMethod.Get, $"{Repo}/branches/release/1.x", HttpStatusCode.OK, """{"name":"release/1.x","protected":true,"protection":{"enabled":true}}""")
            .On(HttpMethod.Get, $"{Repo}/branches/release/1.x/protection", HttpStatusCode.OK, """
                {"required_status_checks":{"strict":true,"contexts":["test"],"checks":[{"context":"test","app_id":null}]},
                 "required_pull_request_reviews":{"dismiss_stale_reviews":false,"require_code_owner_reviews":false,"required_approving_review_count":2,"require_last_push_approval":false},
                 "enforce_admins":{"enabled":false}}
                """);

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "release/1.x");

        rules.ClassicProtection.Should().Be(EForgeClassicProtection.Read);
        rules.RequiredApprovals.Should().Be(2);
        rules.RequiredChecks.Should().Equal(["test"]);
        rules.ClassicRequiredChecks.Should().Equal([new ForgeRequiredCheck("test")], "app_id null is no pin");
        rules.RequireUpToDateBranch.Should().BeTrue();
        rules.HasNativeMergeQueue.Should().BeFalse("the GraphQL read was not answered");
    }

    /// <summary>
    /// #613 item 6: mintplayer-ng-video-player's master, 2026-11-09. A classic rule required GitHub's merge queue; REST answered
    /// <c>[]</c> for the rules and a protection without a word of it, GraphQL answered <c>mergeQueue { … }</c>.
    /// </summary>
    [Fact]
    public async Task A_classic_rule_that_requires_githubs_merge_queue_is_reported()
    {
        string? asked = null;
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/master", HttpStatusCode.OK, "[]")
            .On(HttpMethod.Get, $"{Repo}/branches/master", HttpStatusCode.OK, """{"name":"master","protected":true,"protection":{"enabled":true}}""")
            .On(HttpMethod.Get, $"{Repo}/branches/master/protection", HttpStatusCode.OK, """
                {"required_signatures":{"enabled":false},"enforce_admins":{"enabled":false},"required_linear_history":{"enabled":false},
                 "allow_force_pushes":{"enabled":false},"allow_deletions":{"enabled":false},"lock_branch":{"enabled":false}}
                """)
            .On(HttpMethod.Post, "/graphql", (_, body) =>
            {
                asked = body;
                return StubHttpMessageHandler.Json(HttpStatusCode.OK,
                    """{"data":{"repository":{"mergeQueue":{"id":"MQ_kwDOxyz"}}}}""");
            });

        var rules = await Queue(github).GetBranchRulesAsync(Target(), "master");

        rules.HasNativeMergeQueue.Should().BeTrue();
        rules.ClassicProtection.Should().Be(EForgeClassicProtection.Read);
        asked.Should().Contain("\"branch\":\"master\"").And.Contain("\"owner\":\"acme\"", "values go as variables, never into the query");
        using var json = JsonDocument.Parse(asked!);
        json.RootElement.GetProperty("query").GetString().Should().Be(
            "query($name:String!,$owner:String!,$branch:String){repository(name:$name,owner:$owner){mergeQueue(branch:$branch){id}}}",
            "the typed document as sent, captured live on 2026-11-27");
    }

    [Fact]
    public async Task A_classic_rule_without_githubs_merge_queue_is_not_one()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/master", HttpStatusCode.OK, "[]")
            .On(HttpMethod.Get, $"{Repo}/branches/master", HttpStatusCode.OK, """{"name":"master","protected":true,"protection":{"enabled":true}}""")
            .On(HttpMethod.Get, $"{Repo}/branches/master/protection", HttpStatusCode.OK, """{"enforce_admins":{"enabled":false}}""")
            .On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, """{"data":{"repository":{"mergeQueue":null}}}""");

        (await Queue(github).GetBranchRulesAsync(Target(), "master")).HasNativeMergeQueue.Should().BeFalse();
    }

    /// <summary>
    /// A GraphQL error on the merge-queue read is no queue, and a rate limit is thrown. Octokit.GraphQL's own connection would
    /// turn both into one ResponseDeserializerException with the message only (measured 2026-11-27); the adapter reads the
    /// error types itself.
    /// </summary>
    [Fact]
    public async Task A_graphql_error_on_the_merge_queue_read_is_no_queue_and_a_rate_limit_is_thrown()
    {
        StubGitHub Classic(string answer) => new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/rules/branches/master", HttpStatusCode.OK, "[]")
            .On(HttpMethod.Get, $"{Repo}/branches/master", HttpStatusCode.OK, """{"name":"master","protected":true,"protection":{"enabled":true}}""")
            .On(HttpMethod.Get, $"{Repo}/branches/master/protection", HttpStatusCode.OK, """{"enforce_admins":{"enabled":false}}""")
            .On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, answer);
        var missing = Classic("""
            {"data":{"repository":null},"errors":[{"type":"NOT_FOUND","path":["repository"],"message":"Could not resolve to a Repository with the name 'acme/widget'."}]}
            """);
        var limited = Classic("""{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}""");

        (await Queue(missing).GetBranchRulesAsync(Target(), "master")).HasNativeMergeQueue.Should().BeFalse();
        await Throws<ForgeRequestException>(() => Queue(limited).GetBranchRulesAsync(Target(), "master"));
    }

    // ── Checks ───────────────────────────────────────────────────────────────────────────────────

    private static string CheckRun(long id, string name, string status, string? conclusion, long suite = 11) => $$"""
        {"id":{{id}},"name":"{{name}}","head_sha":"{{Head}}","status":"{{status}}","conclusion":{{(conclusion is null ? "null" : $"\"{conclusion}\"")}},
         "details_url":"https://github.com/acme/widget/actions/runs/1/job/{{id}}","html_url":"https://github.com/acme/widget/runs/{{id}}",
         "app":{"id":15368,"slug":"github-actions","name":"GitHub Actions"},"check_suite":{"id":{{suite}} } }
        """;

    private static StubGitHub WithChecks(StubGitHub github, string runs, string statuses = "[]", string suites = """[{"id":11,"status":"completed","conclusion":"success","app":{"slug":"github-actions"},"latest_check_runs_count":1,"head_sha":"4a5b6c7d8e9f00112233445566778899aabbccdd"}]""")
        => github
            .On(HttpMethod.Get, $"{Repo}/commits/{Head}/check-runs?filter=latest&per_page=100&page=1", HttpStatusCode.OK, $$"""{"total_count":1,"check_runs":{{runs}}}""")
            .On(HttpMethod.Get, $"{Repo}/commits/{Head}/status?per_page=100&page=1", HttpStatusCode.OK, $$"""{"state":"success","sha":"{{Head}}","total_count":1,"statuses":{{statuses}}}""")
            .On(HttpMethod.Get, $"{Repo}/commits/{Head}/check-suites?per_page=100&page=1", HttpStatusCode.OK, $$"""{"total_count":1,"check_suites":{{suites}}}""");

    [Fact]
    public async Task Check_runs_statuses_and_suites_are_read_together()
    {
        var github = WithChecks(new StubGitHub(),
            $"[{CheckRun(1, "ci", "completed", "success")},{CheckRun(2, "regenerate", "in_progress", null)}]",
            """[{"context":"GitGuardian Security Checks","state":"failure","target_url":"https://dashboard.gitguardian.com/x","description":"1 secret"}]""");

        var state = await Queue(github).GetCheckStateAsync(Target(), Head);

        state.CheckRuns.Should().HaveCount(2);
        state.CheckRuns[0].Should().Be(new ForgeCheckRun(1, "ci", "completed", "success", 11, "github-actions", "https://github.com/acme/widget/actions/runs/1/job/1",
            AppId: 15368), "#714 Dec4: the App a pinned check must come from");
        state.CheckRuns[1].Conclusion.Should().BeNull();
        state.Statuses.Should().Equal([new ForgeCommitStatus("GitGuardian Security Checks", "failure", "https://dashboard.gitguardian.com/x")]);
        state.Suites.Should().Equal([new ForgeCheckSuite(11, "completed", "success", "github-actions", 1, RunsFollow: true)]);
    }

    [Fact]
    public async Task Item616_only_github_actions_suites_are_marked_as_getting_runs()
    {
        var github = WithChecks(new StubGitHub(), "[]", suites: """
            [{"id":11,"status":"queued","conclusion":null,"app":{"slug":"github-actions"},"latest_check_runs_count":0},
             {"id":12,"status":"queued","conclusion":null,"app":{"slug":"nx-cloud"},"latest_check_runs_count":0}]
            """);

        var state = await Queue(github).GetCheckStateAsync(Target(), Head);

        state.Suites.Select(suite => (suite.AppSlug, suite.RunsFollow)).Should().Equal([("github-actions", true), ("nx-cloud", false)]);
    }

    [Fact]
    public async Task A_full_page_is_followed_by_the_next()
    {
        var firstPage = string.Join(",", Enumerable.Range(1, 100).Select(i => CheckRun(i, $"job-{i:000}", "completed", "success")));
        var github = WithChecks(new StubGitHub(), $"[{firstPage}]")
            .On(HttpMethod.Get, $"{Repo}/commits/{Head}/check-runs?filter=latest&per_page=100&page=2", HttpStatusCode.OK,
                $$"""{"total_count":101,"check_runs":[{{CheckRun(101, "job-101", "completed", "success")}}]}""");

        var state = await Queue(github).GetCheckStateAsync(Target(), Head);

        state.CheckRuns.Should().HaveCount(101);
    }

    /// <remarks>
    /// Our own check is on the pinned head in every state it can be in at enqueue: the "Not queued" check with its button
    /// (neutral, §0 O30), an earlier run's end, or a run in progress.
    /// </remarks>
    [Theory]
    [InlineData("completed", "neutral")]
    [InlineData("completed", "success")]
    [InlineData("in_progress", null)]
    public async Task The_expected_minimum_set_is_every_name_once_without_our_own_check(string status, string? conclusion)
    {
        var github = WithChecks(new StubGitHub(),
            $"[{CheckRun(1, "ci", "completed", "success")},{CheckRun(2, CheckGate.QueueCheckName, status, conclusion)},{CheckRun(3, "build", "completed", "failure")}]",
            """[{"context":"ci","state":"success","target_url":null},{"context":"GitGuardian Security Checks","state":"success","target_url":null}]""");

        var checks = await Queue(github).GetChecksOnCommitAsync(Target(), Head);

        checks.Select(check => check.Name).Should().Equal(["GitGuardian Security Checks", "build", "ci"]);
        checks.Should().AllSatisfy(check => check.OnPullRequest.Should().BeTrue("the head of a pull request"));
        checks[0].Should().Be(new ForgeReportedCheck("GitGuardian Security Checks", EForgeCheckKind.Status, null, OnPullRequest: true));
        checks[2].Should().Be(new ForgeReportedCheck("ci", EForgeCheckKind.CheckRun, "github-actions", OnPullRequest: true, AppId: 15368),
            "a run and a status of one name are one name, and the run says which App reported it (#714 Dec4)");
    }

    [Fact]
    public async Task A_sha_that_is_not_one_is_refused_before_any_call()
    {
        var github = new StubGitHub();
        await Throws<ArgumentException>(() => Queue(github).GetCheckStateAsync(Target(), "../../user"));
        github.Calls.Should().BeEmpty();
    }

    // ── Dispatch and runs ────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_dispatch_asks_for_the_run_and_returns_it()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/actions/workflows/regenerate.yml/dispatches", (_, body) =>
        {
            posted = body;
            // Live (spikes_live.md S2a).
            return StubHttpMessageHandler.Json(HttpStatusCode.OK, """
                {"workflow_run_id":38538777260,"run_url":"https://api.github.com/repos/acme/widget/actions/runs/38538777260","html_url":"https://github.com/acme/widget/actions/runs/38538777260"}
                """);
        });

        var dispatch = await Queue(github).DispatchWorkflowAsync(Target(), "regenerate.yml", "mq/main/pr-1",
            new Dictionary<string, string> { ["expected_sha"] = Head });

        dispatch.Should().Be(new ForgeWorkflowDispatch(EForgeDispatchOutcome.Dispatched, 38538777260, "https://github.com/acme/widget/actions/runs/38538777260", null));
        using var json = JsonDocument.Parse(posted!);
        json.RootElement.GetProperty("ref").GetString().Should().Be("mq/main/pr-1");
        json.RootElement.GetProperty("return_run_details").GetBoolean().Should().BeTrue();
        json.RootElement.GetProperty("inputs").GetProperty("expected_sha").GetString().Should().Be(Head);
    }

    [Theory]
    // Live: a workflow only on the mq/ ref is never registered (S2 c1)...
    [InlineData(HttpStatusCode.NotFound, """{"message":"Not Found","documentation_url":"https://docs.github.com/rest/actions/workflows#create-a-workflow-dispatch-event","status":"404"}""", EForgeDispatchOutcome.WorkflowNotFound, "Not Found")]
    // ...and one whose file at the ref lost its trigger is refused (S2 c2).
    [InlineData(HttpStatusCode.UnprocessableEntity, """{"message":"Workflow does not have 'workflow_dispatch' trigger","documentation_url":"https://docs.github.com/rest/actions/workflows#create-a-workflow-dispatch-event","status":"422"}""", EForgeDispatchOutcome.Refused, "Workflow does not have 'workflow_dispatch' trigger")]
    public async Task A_dispatch_GitHub_cannot_run_is_an_outcome(HttpStatusCode status, string body, EForgeDispatchOutcome outcome, string message)
    {
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/actions/workflows/regenerate.yml/dispatches", status, body);

        var dispatch = await Queue(github).DispatchWorkflowAsync(Target(), "regenerate.yml", "mq/main/pr-1", new Dictionary<string, string>());

        dispatch.Outcome.Should().Be(outcome);
        dispatch.Message.Should().Be(message);
        dispatch.RunId.HasValue.Should().BeFalse();
    }

    [Fact]
    public async Task A_dispatch_without_run_details_is_dispatched_but_uncorrelated()
    {
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/actions/workflows/regenerate.yml/dispatches",
            (_, _) => new HttpResponseMessage(HttpStatusCode.NoContent));

        var dispatch = await Queue(github).DispatchWorkflowAsync(Target(), "regenerate.yml", "mq/main/pr-1", new Dictionary<string, string>());

        dispatch.Should().Be(new ForgeWorkflowDispatch(EForgeDispatchOutcome.Dispatched, null, null, null));
    }

    [Fact]
    public async Task A_dispatch_refused_for_a_permission_names_it()
    {
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/actions/workflows/regenerate.yml/dispatches",
            (_, _) => WithHeader(StubHttpMessageHandler.Json(HttpStatusCode.Forbidden,
                """{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}"""),
                "X-Accepted-GitHub-Permissions", "actions=write"));

        var thrown = await Throws<ForgeAccessDeniedException>(() =>
            Queue(github).DispatchWorkflowAsync(Target(), "regenerate.yml", "mq/main/pr-1", new Dictionary<string, string>()));

        thrown.RequiredPermission.Should().Be("actions=write");
    }

    [Fact]
    public async Task A_rate_limit_is_retryable_not_a_refusal()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/actions/runs/1",
            (_, _) => WithHeader(StubHttpMessageHandler.Json(HttpStatusCode.Forbidden,
                """{"message":"API rate limit exceeded for installation ID 4242.","documentation_url":"https://docs.github.com/rest/overview/resources-in-the-rest-api#rate-limiting"}"""),
                "x-ratelimit-remaining", "0"));

        var thrown = await Throws<ForgeRequestException>(() => Queue(github).GetWorkflowRunAsync(Target(), 1));
        thrown.StatusCode.Should().Be(429);
    }

    [Theory]
    [InlineData("../ci.yml")]
    [InlineData("ci.sh")]
    [InlineData("sub/ci.yml")]
    public async Task A_workflow_that_is_not_a_file_name_is_refused(string file)
    {
        var github = new StubGitHub();
        await Throws<ArgumentException>(() =>
            Queue(github).DispatchWorkflowAsync(Target(), file, "mq/main/pr-1", new Dictionary<string, string>()));
        github.Calls.Should().BeEmpty();
    }

    [Fact]
    public async Task A_run_reports_the_sha_it_built()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/actions/runs/38538867631", HttpStatusCode.OK, """
            {"id":38538867631,"name":"regenerate","head_branch":"mq/main/pr-1","head_sha":"f4fe1f2c0ffee0000000000000000000000000aa",
             "path":".github/workflows/regenerate.yml","event":"workflow_dispatch","status":"completed","conclusion":"success",
             "html_url":"https://github.com/acme/widget/actions/runs/38538867631","pull_requests":[]}
            """);

        var run = await Queue(github).GetWorkflowRunAsync(Target(), 38538867631);

        run.Should().Be(new ForgeWorkflowRun(38538867631, "completed", "success", "f4fe1f2c0ffee0000000000000000000000000aa", "mq/main/pr-1",
            "https://github.com/acme/widget/actions/runs/38538867631"));
        run!.IsCompleted.Should().BeTrue();
    }

    [Fact]
    public async Task A_run_reports_its_workflow_and_latest_attempt()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/actions/runs/38538867631", HttpStatusCode.OK, """
            {"id":38538867631,"workflow_id":161335,"run_attempt":2,"head_branch":"master","head_sha":"f4fe1f2c0ffee0000000000000000000000000aa",
             "status":"completed","conclusion":"failure","html_url":"https://github.com/acme/widget/actions/runs/38538867631"}
            """);

        var run = await Queue(github).GetWorkflowRunAsync(Target(), 38538867631);

        run!.WorkflowId.Should().Be(161335);
        run.Attempt.Should().Be(2);
    }

    [Fact]
    public async Task A_newer_unfinished_run_of_the_same_workflow_and_branch_is_found()
    {
        // docs.github.com/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow (a workflow id works as well as its file name)
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/actions/workflows/161335/runs?per_page=30&branch=master", HttpStatusCode.OK, """
            {"total_count":3,"workflow_runs":[
              {"id":300,"status":"queued","conclusion":null},
              {"id":200,"status":"completed","conclusion":"failure"},
              {"id":100,"status":"in_progress","conclusion":null}]}
            """);
        var queue = Queue(github);
        ForgeWorkflowRun Run(long id) => new(id, "completed", "failure", "f4fe", "master", null, 161335);

        (await queue.HasNewerUnfinishedRunAsync(Target(), Run(200))).Should().BeTrue("300 is newer and queued");
        (await queue.HasNewerUnfinishedRunAsync(Target(), Run(300))).Should().BeFalse("100 is unfinished but older");
        (await queue.HasNewerUnfinishedRunAsync(Target(), Run(200) with { WorkflowId = null })).Should().BeFalse("no workflow to list");
    }

    [Fact]
    public async Task A_failed_run_is_rerun_and_one_that_cannot_be_is_false_and_a_missing_permission_throws()
    {
        // docs.github.com/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run: 201 Created.
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/actions/runs/41/rerun-failed-jobs", HttpStatusCode.Created, "{}")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/42/rerun-failed-jobs", HttpStatusCode.UnprocessableEntity, """{"message":"This workflow run cannot be rerun."}""")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/45/rerun-failed-jobs", HttpStatusCode.Forbidden, """{"message":"The workflow run containing this job is already running"}""")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/43/rerun-failed-jobs", (_, _) => WithHeader(
                new HttpResponseMessage(HttpStatusCode.Forbidden) { Content = new StringContent("""{"message":"Resource not accessible by integration"}""") },
                "X-Accepted-GitHub-Permissions", "actions=write"));
        var queue = Queue(github);

        (await queue.RerunFailedJobsAsync(Target(), 41)).Should().BeTrue();
        (await queue.RerunFailedJobsAsync(Target(), 42)).Should().BeFalse("422: too old, or nothing failed");
        (await queue.RerunFailedJobsAsync(Target(), 44)).Should().BeFalse("404: no such run");
        (await queue.RerunFailedJobsAsync(Target(), 45)).Should().BeFalse("403 already running is not a missing permission (#589 D4)");
        await Throws<ForgeAccessDeniedException>(() => queue.RerunFailedJobsAsync(Target(), 43));
    }

    [Fact]
    public async Task A_missing_run_is_null()
        => (await Queue(new StubGitHub()).GetWorkflowRunAsync(Target(), 1)).Should().BeNull();

    [Fact]
    public async Task A_run_is_cancelled_and_one_that_already_finished_or_is_gone_is_nothing_to_cancel()
    {
        // docs.github.com/rest/actions/workflow-runs#cancel-a-workflow-run: 202 accepted, 409 when it can no longer be.
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/actions/runs/38538867631/cancel", HttpStatusCode.Accepted, "{}")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/38538867632/cancel", HttpStatusCode.Conflict, """{"message":"Cannot cancel a workflow run that is completed.","status":"409"}""");
        var queue = Queue(github);

        (await queue.CancelWorkflowRunAsync(Target(), 38538867631)).Should().BeTrue();
        (await queue.CancelWorkflowRunAsync(Target(), 38538867632)).Should().BeFalse("409: the run already completed");
        (await queue.CancelWorkflowRunAsync(Target(), 38538867633)).Should().BeFalse("404: there is no such run");
    }

    [Fact]
    public async Task The_runs_of_a_workflow_on_a_branch_are_listed_newest_first()
    {
        // docs.github.com/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/actions/workflows/regenerate.yml/runs?branch=mq%2Fmain%2Fpr-1&per_page=20", HttpStatusCode.OK, """
            {"total_count":2,"workflow_runs":[
              {"id":38538867632,"name":"regenerate","head_branch":"mq/main/pr-1","head_sha":"f4fe1f2c0ffee0000000000000000000000000ab",
               "event":"workflow_dispatch","status":"in_progress","conclusion":null,"html_url":"https://github.com/acme/widget/actions/runs/38538867632"},
              {"id":38538867631,"name":"regenerate","head_branch":"mq/main/pr-1","head_sha":"f4fe1f2c0ffee0000000000000000000000000aa",
               "event":"workflow_dispatch","status":"completed","conclusion":"cancelled","html_url":"https://github.com/acme/widget/actions/runs/38538867631"}]}
            """);

        var runs = await Queue(github).ListWorkflowRunsAsync(Target(), "regenerate.yml", "mq/main/pr-1");

        runs.Should().Equal([
            new ForgeWorkflowRun(38538867632, "in_progress", null, "f4fe1f2c0ffee0000000000000000000000000ab", "mq/main/pr-1", "https://github.com/acme/widget/actions/runs/38538867632"),
            new ForgeWorkflowRun(38538867631, "completed", "cancelled", "f4fe1f2c0ffee0000000000000000000000000aa", "mq/main/pr-1", "https://github.com/acme/widget/actions/runs/38538867631"),
        ]);
        (await Queue(new StubGitHub()).ListWorkflowRunsAsync(Target(), "regenerate.yml", "mq/main/pr-1")).Should().BeEmpty("a workflow GitHub does not know has no runs");
        await Throws<ArgumentException>(() => Queue(new StubGitHub()).ListWorkflowRunsAsync(Target(), "../ci.yml", "mq/main/pr-1"));
    }

    /// <summary>GitHub's <c>branch</c> filter compares names only (docs/automatic_releases_PRD.md D6).</summary>
    [Fact]
    public async Task A_listed_run_of_a_pull_request_or_of_another_repository_is_marked_foreign()
    {
        static string Run(long id, string cause, string head) => $$"""
            {"id":{{id}},"head_branch":"master","head_sha":"{{Head}}","event":"{{cause}}","status":"completed","conclusion":"success","head_repository":{{head}}}
            """;
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/actions/workflows/release.yml/runs?branch=master&per_page=20", HttpStatusCode.OK, $$"""
            {"total_count":5,"workflow_runs":[
              {{Run(5, "pull_request", """{"id":555}""")}},{{Run(4, "pull_request_target", """{"id":910040}""")}},{{Run(3, "push", """{"id":555}""")}},
              {{Run(2, "push", """{"id":910040}""")}},{{Run(1, "workflow_dispatch", "null")}}]}
            """);

        var runs = await Queue(github).ListWorkflowRunsAsync(Target(), "release.yml", "master");

        runs.Where(r => r.Foreign).Select(r => r.Id).Should().Equal(5, 4, 3);
        runs.Where(r => !r.Foreign).Select(r => r.Id).Should().Equal(2, 1);
    }

    [Fact]
    public async Task A_cancel_refused_for_a_permission_names_it_and_a_server_error_is_retryable()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/actions/runs/1/cancel", (_, _) => WithHeader(
                new HttpResponseMessage(HttpStatusCode.Forbidden) { Content = new StringContent("""{"message":"Resource not accessible by integration"}""") },
                "X-Accepted-GitHub-Permissions", "actions=write"))
            .On(HttpMethod.Post, $"{Repo}/actions/runs/2/cancel", HttpStatusCode.InternalServerError, """{"message":"Server Error"}""");
        var queue = Queue(github);

        (await Throws<ForgeAccessDeniedException>(() => queue.CancelWorkflowRunAsync(Target(), 1))).RequiredPermission.Should().Be("actions=write");
        (await Throws<ForgeRequestException>(() => queue.CancelWorkflowRunAsync(Target(), 2))).StatusCode.Should().Be(500);
    }

    // ── Branch heads and re-runs (M5) ────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_branch_head_is_read_from_its_one_ref()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/git/ref/heads/release/2.x", HttpStatusCode.OK, $$$"""
            {"ref":"refs/heads/release/2.x","node_id":"REF_x","url":"https://api.github.com/repos/acme/widget/git/refs/heads/release/2.x",
             "object":{"sha":"{{{Head}}}","type":"commit","url":"https://api.github.com/repos/acme/widget/git/commits/{{{Head}}}"}}
            """);

        (await Queue(github).GetBranchHeadAsync(Target(), "release/2.x")).Should().Be(Head);
    }

    [Fact]
    public async Task A_missing_branch_has_no_head()
        => (await Queue(new StubGitHub()).GetBranchHeadAsync(Target(), "gone")).Should().BeNull();

    [Fact]
    public async Task Branches_are_listed_by_prefix_from_the_matching_refs()
    {
        // #570 M8 (D4): which release lines exist.
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/git/matching-refs/heads/release/?per_page=100&page=1", HttpStatusCode.OK, """
            [{"ref":"refs/heads/release/dotnet-10.x","object":{"sha":"a","type":"commit"}},
             {"ref":"refs/heads/release/dotnet-11.x","object":{"sha":"b","type":"commit"}}]
            """);

        (await Queue(github).ListBranchesAsync(Target(), "release/")).Should().Equal(["release/dotnet-10.x", "release/dotnet-11.x"]);
    }

    [Fact]
    public async Task D2_a_branch_is_renamed_and_a_taken_name_says_why_not()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/branches/release/6.0/rename", HttpStatusCode.Created, """{"name":"release/dotnet-6.x"}""")
            .On(HttpMethod.Post, $"{Repo}/branches/release/7.0/rename", HttpStatusCode.UnprocessableEntity, """{"message":"New branch already exists"}""");

        (await Queue(github).RenameBranchAsync(Target(), "release/6.0", "release/dotnet-6.x")).Should().BeNull();
        (await Queue(github).RenameBranchAsync(Target(), "release/7.0", "release/dotnet-7.x")).Should().Contain("422");
    }

    [Fact]
    public async Task A_prefix_with_an_empty_or_dot_segment_is_refused()
        => await Throws<ArgumentException>(() => Queue(new StubGitHub()).ListBranchesAsync(Target(), "release/../"));

    /// <summary>An Actions job's check run as GitHub lists it: <c>details_url</c> names its workflow run (#589 D3, measured 2026-11-07).</summary>
    private static ForgeCheckRun Job(long id, long workflowRun, long suite)
        => new(id, $"job {id}", "completed", "failure", suite, "github-actions", $"https://github.com/octo/repo/actions/runs/{workflowRun}/job/{id}");

    [Fact]
    public async Task Failed_jobs_of_one_workflow_run_rerun_through_one_call_and_another_apps_check_is_rerequested()
    {
        // PR #586 (#589): two failed jobs of run 42348601700. Re-running them one by one got 403 "already running" on the second.
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/actions/runs/700/rerun-failed-jobs", HttpStatusCode.Created, "{}")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/800/rerun-failed-jobs", HttpStatusCode.Created, "{}")
            .On(HttpMethod.Post, $"{Repo}/check-runs/502/rerequest", HttpStatusCode.Created, "{}");
        var queue = Queue(github);

        (await queue.RerunChecksAsync(Target(),
        [
            Job(501, 700, 11), Job(503, 700, 11), Job(504, 800, 12),
            new ForgeCheckRun(502, "scan", "completed", "failure", 13, "scanner", null),
        ])).Should().Be(4);

        github.Calls.Should().Equal([
            $"POST {Repo}/check-runs/502/rerequest",
            $"POST {Repo}/actions/runs/700/rerun-failed-jobs",
            $"POST {Repo}/actions/runs/800/rerun-failed-jobs",
        ], "one call per workflow run, never one per job");
    }

    [Fact]
    public async Task A_job_without_a_run_url_finds_its_run_through_its_suite_and_one_without_either_reruns_alone()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/actions/runs?check_suite_id=11&per_page=1", HttpStatusCode.OK, """{"total_count":1,"workflow_runs":[{"id":700}]}""")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/700/rerun-failed-jobs", HttpStatusCode.Created, "{}")
            .On(HttpMethod.Post, $"{Repo}/actions/jobs/505/rerun", HttpStatusCode.Created, "{}");
        var queue = Queue(github);

        (await queue.RerunChecksAsync(Target(),
        [
            new ForgeCheckRun(501, "a", "completed", "failure", 11, "github-actions", null),
            new ForgeCheckRun(503, "b", "completed", "failure", 11, "github-actions", "https://example.com/not-a-job"),
            new ForgeCheckRun(505, "c", "completed", "failure", null, "github-actions", null),
        ])).Should().Be(3);

        github.Calls.Should().ContainSingle(c => c.Contains("check_suite_id"), "the suite is looked up once");
        github.Calls.Should().ContainSingle(c => c.EndsWith("/rerun-failed-jobs"));
    }

    [Fact]
    public void A_run_url_is_read_only_from_an_actions_job_url()
    {
        GitHubForgeMergeQueue.WorkflowRunIdOf("https://github.com/o/r/actions/runs/42348601700/job/128333608393").Should().Be(42348601700);
        GitHubForgeMergeQueue.WorkflowRunIdOf("https://github.com/o/r/actions/runs/42/job/7?pr=586").Should().Be(42);
        GitHubForgeMergeQueue.WorkflowRunIdOf("https://github.com/o/r/actions/runs/42").HasValue.Should().BeFalse();
        GitHubForgeMergeQueue.WorkflowRunIdOf("https://github.com/o/r/actions/runs/0/job/7").HasValue.Should().BeFalse();
        GitHubForgeMergeQueue.WorkflowRunIdOf(null).HasValue.Should().BeFalse();
    }

    [Fact]
    public async Task A_run_that_cannot_be_rerun_or_is_already_running_counts_nothing_and_a_missing_permission_throws()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/actions/runs/700/rerun-failed-jobs", HttpStatusCode.UnprocessableEntity, """{"message":"This workflow run is too old to re-run."}""")
            // #589 D4: GitHub's answer for a run that is in progress. Not a missing permission.
            .On(HttpMethod.Post, $"{Repo}/actions/runs/800/rerun-failed-jobs", HttpStatusCode.Forbidden, """{"message":"The workflow run containing this job is already running"}""")
            .On(HttpMethod.Post, $"{Repo}/actions/jobs/505/rerun", HttpStatusCode.Forbidden, """{"message":"The workflow run containing this job is already running"}""")
            .On(HttpMethod.Post, $"{Repo}/actions/runs/900/rerun-failed-jobs", (_, _) => WithHeader(
                new HttpResponseMessage(HttpStatusCode.Forbidden) { Content = new StringContent("""{"message":"Resource not accessible by integration"}""") },
                "X-Accepted-GitHub-Permissions", "actions=write"));
        var queue = Queue(github);

        (await queue.RerunChecksAsync(Target(), [Job(501, 700, 11), Job(503, 800, 12)])).Should().Be(0);
        (await queue.RerunChecksAsync(Target(), [new ForgeCheckRun(505, "c", "completed", "failure", null, "github-actions", null)])).Should().Be(0);
        (await Throws<ForgeAccessDeniedException>(() => queue.RerunChecksAsync(Target(), [Job(504, 900, 13)])))
            .RequiredPermission.Should().Be("actions=write");
    }

    // ── Artifacts ────────────────────────────────────────────────────────────────────────────────

    private static byte[] Zip(params (string Name, byte[] Content)[] entries)
    {
        using var buffer = new MemoryStream();
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true))
        {
            foreach (var (name, content) in entries)
            {
                using var stream = zip.CreateEntry(name).Open();
                stream.Write(content);
            }
        }
        return buffer.ToArray();
    }

    private static string Artifacts(long size, bool expired = false) => $$"""
        {"total_count":1,"artifacts":[{"id":5,"node_id":"MDg6QXJ0aWZhY3Q1","name":"merge-queue-patch","size_in_bytes":{{size}},
          "url":"https://api.github.com/repos/acme/widget/actions/artifacts/5",
          "archive_download_url":"https://api.github.com/repos/acme/widget/actions/artifacts/5/zip",
          "expired":{{(expired ? "true" : "false")}},"digest":"sha256:0d1f","created_at":"2026-10-14T08:58:10Z","expires_at":"2027-01-12T08:58:01Z"}]}
        """;

    private static StubGitHub WithArtifact(byte[] zip, bool expired = false)
        => new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/actions/runs/38538777260/artifacts?name=merge-queue-patch&per_page=100&page=1", HttpStatusCode.OK, Artifacts(zip.Length, expired))
            // Live (S2d): the archive URL redirects to signed blob storage.
            .On(HttpMethod.Get, $"{Repo}/actions/artifacts/5/zip", (_, _) =>
            {
                var redirect = new HttpResponseMessage(HttpStatusCode.Found);
                redirect.Headers.Location = new Uri("https://blob.example.net/artifact-5.zip?sig=x");
                return redirect;
            })
            .On(HttpMethod.Get, "/artifact-5.zip", (_, _) => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(zip) });

    [Fact]
    public async Task The_artifacts_one_file_is_returned_and_the_blob_gets_no_credential()
    {
        var patch = Encoding.UTF8.GetBytes("diff --git a/App_Data/modelHashes.json b/App_Data/modelHashes.json\n");
        var github = WithArtifact(Zip(("patch.txt", patch)));

        var download = await Queue(github).DownloadArtifactAsync(Target(), 38538777260, "merge-queue-patch", 1024 * 1024);

        download.Outcome.Should().Be(EForgeArtifactOutcome.Ok, download.Detail);
        download.FileName.Should().Be("patch.txt");
        download.Content.Should().Equal(patch);
        var requests = github.Rest.Requests.ToList();
        requests.Single(r => r.Uri!.Host == "blob.example.net").AuthorizationParameter.Should().BeNull();
        requests.Single(r => r.Uri!.AbsolutePath.EndsWith("/zip")).AuthorizationParameter.Should().Be(StubGitHub.InstallationToken);
    }

    [Fact]
    public async Task An_artifact_declared_too_large_is_never_downloaded()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/actions/runs/1/artifacts?name=merge-queue-patch&per_page=100&page=1", HttpStatusCode.OK, Artifacts(5_000_000));

        var download = await Queue(github).DownloadArtifactAsync(Target(), 1, "merge-queue-patch", 2 * 1024 * 1024);

        download.Outcome.Should().Be(EForgeArtifactOutcome.TooLarge);
        github.Calls.Should().NotContain(call => call.Contains("/zip"));
    }

    [Fact]
    public async Task An_archive_larger_than_it_was_declared_is_cut_off()
    {
        var big = new byte[64 * 1024];
        Random.Shared.NextBytes(big);
        var zip = Zip(("patch.txt", big));
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/actions/runs/1/artifacts?name=merge-queue-patch&per_page=100&page=1", HttpStatusCode.OK, Artifacts(100))
            .On(HttpMethod.Get, $"{Repo}/actions/artifacts/5/zip", (_, _) => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(zip) });

        (await Queue(github).DownloadArtifactAsync(Target(), 1, "merge-queue-patch", 16 * 1024)).Outcome.Should().Be(EForgeArtifactOutcome.TooLarge);
    }

    [Fact]
    public async Task An_expired_artifact_is_reported_as_such()
    {
        var github = WithArtifact(Zip(("patch.txt", [1])), expired: true);
        (await Queue(github).DownloadArtifactAsync(Target(), 38538777260, "merge-queue-patch", 1024)).Outcome.Should().Be(EForgeArtifactOutcome.Expired);
    }

    [Fact]
    public async Task A_run_without_the_artifact_is_not_found()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/actions/runs/1/artifacts?name=merge-queue-patch&per_page=100&page=1", HttpStatusCode.OK, """{"total_count":0,"artifacts":[]}""");
        (await Queue(github).DownloadArtifactAsync(Target(), 1, "merge-queue-patch", 1024)).Outcome.Should().Be(EForgeArtifactOutcome.NotFound);
    }

    [Fact]
    public void A_zip_bomb_is_refused_while_inflating()
    {
        // 8 MiB of zeros compresses to a few KiB: the archive passes its cap, the file does not.
        var zip = Zip(("patch.txt", new byte[8 * 1024 * 1024]));
        zip.Length.Should().BeLessThan(64 * 1024);

        GitHubForgeMergeQueue.ReadSingleFile(zip, 64 * 1024).Outcome.Should().Be(EForgeArtifactOutcome.TooLarge);
    }

    [Fact]
    public void An_archive_of_two_files_is_invalid_and_directories_do_not_count()
    {
        GitHubForgeMergeQueue.ReadSingleFile(Zip(("a.txt", [1]), ("b.txt", [2])), 1024).Outcome.Should().Be(EForgeArtifactOutcome.Invalid);
        GitHubForgeMergeQueue.ReadSingleFile(Zip(("out/", []), ("out/patch.txt", [7])), 1024).Content.Should().Equal([(byte)7]);
    }

    [Fact]
    public void Bytes_that_are_not_a_zip_are_invalid()
        => GitHubForgeMergeQueue.ReadSingleFile(Encoding.UTF8.GetBytes("<html>proxy error</html>"), 1024)
            .Outcome.Should().Be(EForgeArtifactOutcome.Invalid);

    // ── Workflow file identity (D12) ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_files_blob_sha_is_read_at_a_ref()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/contents/.github/workflows/regenerate.yml?ref=mq%2Fmain%2Fpr-1", HttpStatusCode.OK, """
            {"name":"regenerate.yml","path":".github/workflows/regenerate.yml","sha":"3d21ec53a331a6f037a91c368710b99387d012c1","size":512,
             "type":"file","encoding":"base64","content":"bmFtZTogcmVnZW5lcmF0ZQo=",
             "url":"https://api.github.com/repos/acme/widget/contents/.github/workflows/regenerate.yml?ref=mq/main/pr-1"}
            """);

        (await Queue(github).GetFileBlobShaAsync(Target(), "mq/main/pr-1", ".github/workflows/regenerate.yml"))
            .Should().Be("3d21ec53a331a6f037a91c368710b99387d012c1");
    }

    [Fact]
    public async Task A_directory_or_a_missing_file_has_no_blob()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/contents/.github/workflows?ref=main", HttpStatusCode.OK, """[{"name":"ci.yml","type":"file","sha":"aa"}]""");
        var queue = Queue(github);

        (await queue.GetFileBlobShaAsync(Target(), "main", ".github/workflows")).Should().BeNull();
        (await queue.GetFileBlobShaAsync(Target(), "main", ".github/workflows/gone.yml")).Should().BeNull();
    }

    [Fact]
    public async Task A_path_that_climbs_is_refused()
        => await Throws<ArgumentException>(() => Queue(new StubGitHub()).GetFileBlobShaAsync(Target(), "main", ".github/../secrets"));

    // ── The fork precondition's reads (§0 D65) ───────────────────────────────────────────────────

    private const string BlobCi = "1111111111111111111111111111111111111111";
    private const string BlobRelease = "2222222222222222222222222222222222222222";
    private const string BlobReadme = "3333333333333333333333333333333333333333";

    /// <summary><c>GET /git/blobs/{sha}</c>'s answer; GitHub wraps the base64 every 60 characters.</summary>
    private static string Blob(byte[] content, bool wrap = true)
    {
        var base64 = Convert.ToBase64String(content);
        var wrapped = wrap ? string.Join('\n', base64.Chunk(60).Select(c => new string(c))) + "\n" : base64;
        return JsonSerializer.Serialize(new { sha = "x", size = content.Length, encoding = "base64", content = wrapped });
    }

    [Fact]
    public async Task The_workflow_files_at_a_ref_are_listed_and_read_whole_from_their_blobs()
    {
        var ci = "name: ci\non:\n  push:\n    branches-ignore: ['mq/**']\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: " + new string('x', 200) + "\n";
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/contents/.github/workflows?ref={Head}", HttpStatusCode.OK, $$"""
                [{"name":"release.YAML","path":".github/workflows/release.YAML","type":"file","size":11,"sha":"{{BlobRelease}}"},
                 {"name":"ci.yml","path":".github/workflows/ci.yml","type":"file","size":{{ci.Length}},"sha":"{{BlobCi}}"},
                 {"name":"README.md","path":".github/workflows/README.md","type":"file","size":6,"sha":"{{BlobReadme}}"},
                 {"name":"shared","path":".github/workflows/shared","type":"dir","size":0,"sha":"{{BlobReadme}}"}]
                """)
            .On(HttpMethod.Get, $"{Repo}/git/blobs/{BlobCi}", HttpStatusCode.OK, Blob(System.Text.Encoding.UTF8.GetBytes(ci)))
            .On(HttpMethod.Get, $"{Repo}/git/blobs/{BlobRelease}", HttpStatusCode.OK, Blob([0xEF, 0xBB, 0xBF, .. "on: [push]\n"u8.ToArray()]));

        var files = await Queue(github).GetWorkflowFilesAsync(Target(), Head);

        files.Should().Equal([new ForgeWorkflowFile(".github/workflows/ci.yml", ci), new ForgeWorkflowFile(".github/workflows/release.YAML", "on: [push]\n")]);
        github.Calls.Should().NotContain(c => c.Contains(BlobReadme, StringComparison.Ordinal), "only workflow names are read");
    }

    [Fact]
    public async Task A_ref_without_a_workflows_folder_has_no_workflows()
        => (await Queue(new StubGitHub()).GetWorkflowFilesAsync(Target(), "main")).Should().BeEmpty();

    /// <summary>Never left out: what cannot be read whole is listed without content, and the caller counts it as unsafe.</summary>
    [Fact]
    public async Task A_workflow_that_cannot_be_read_whole_is_listed_unreadable_not_left_out()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/contents/.github/workflows?ref=main", HttpStatusCode.OK, $$"""
                [{"name":"link.yml","path":".github/workflows/link.yml","type":"symlink","size":12,"sha":"{{BlobCi}}"},
                 {"name":"huge.yml","path":".github/workflows/huge.yml","type":"file","size":{{ForgeWorkflowFile.MaxBytes + 1}},"sha":"{{BlobRelease}}"},
                 {"name":"latin1.yml","path":".github/workflows/latin1.yml","type":"file","size":3,"sha":"{{BlobReadme}}"}]
                """)
            .On(HttpMethod.Get, $"{Repo}/git/blobs/{BlobReadme}", HttpStatusCode.OK, Blob([0x6F, 0x6E, 0xE9], wrap: false));

        var files = await Queue(github).GetWorkflowFilesAsync(Target(), "main");

        files.Select(f => (f.Path, f.Content)).Should().Equal([
            (".github/workflows/huge.yml", (string?)null), (".github/workflows/latin1.yml", null), (".github/workflows/link.yml", null)]);
        files.Should().OnlyContain(f => f.Unreadable != null);
        github.Calls.Should().NotContain(c => c.Contains(BlobRelease, StringComparison.Ordinal) || c.Contains($"blobs/{BlobCi}", StringComparison.Ordinal),
            "neither the oversized file nor the symlink is fetched");
    }

    [Fact]
    public async Task A_workflows_path_that_is_not_a_folder_is_one_unreadable_entry()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/contents/.github/workflows?ref=main", HttpStatusCode.OK,
            $$"""{"name":"workflows","path":".github/workflows","type":"symlink","sha":"{{BlobCi}}"}""");

        var files = await Queue(github).GetWorkflowFilesAsync(Target(), "main");

        files.Should().ContainSingle().Which.Content.Should().BeNull();
    }

    [Fact]
    public async Task A_refused_listing_names_the_permission_and_a_server_error_is_retryable()
    {
        var refused = new StubGitHub().On(HttpMethod.Get, $"{Repo}/contents/.github/workflows?ref=main", HttpStatusCode.Forbidden,
            """{"message":"Resource not accessible by integration"}""");
        var failing = new StubGitHub().On(HttpMethod.Get, $"{Repo}/contents/.github/workflows?ref=main", HttpStatusCode.BadGateway, """{"message":"Server Error"}""");

        await Throws<ForgeAccessDeniedException>(() => Queue(refused).GetWorkflowFilesAsync(Target(), "main"));
        await Throws<ForgeRequestException>(() => Queue(failing).GetWorkflowFilesAsync(Target(), "main"));
    }

    // ── The merge (D13, D17) ─────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_merge_request_is_a_direct_squash_that_never_bypasses_and_names_its_api_version()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Put, $"{Repo}/pulls/1/merge-async", (_, body) =>
        {
            posted = body;
            // Live (spikes_app.md h1-retry).
            return StubHttpMessageHandler.Json(HttpStatusCode.Accepted, $$"""
                {"status":"pending","details":{"message":"Merge request enqueued.","uuid":"{{Uuid}}","merge_method":"squash","merge_action":"direct_merge","expected_head_sha":"{{Head}}","bypass_rules":false } }
                """);
        });

        var request = await Queue(github).RequestMergeAsync(Target(), 1, Head, EForgeMergeMethod.Squash, "Add widget (#1)", "body");

        request.Should().Be(new ForgeMergeRequest(EForgeMergeState.Pending, Uuid, null, "Merge request enqueued."));
        using var json = JsonDocument.Parse(posted!);
        json.RootElement.GetProperty("sha").GetString().Should().Be(Head);
        json.RootElement.GetProperty("merge_method").GetString().Should().Be("squash");
        json.RootElement.GetProperty("merge_action").GetString().Should().Be("direct_merge");
        json.RootElement.GetProperty("bypass_rules").GetBoolean().Should().BeFalse();
        json.RootElement.GetProperty("commit_title").GetString().Should().Be("Add widget (#1)");
        github.ApiVersions.Single(v => v.Call == $"PUT {Repo}/pulls/1/merge-async").ApiVersion.Should().Be(GitHubForgeMergeQueue.MergeAsyncApiVersion);
    }

    [Fact]
    public async Task A_stale_head_is_its_own_state()
    {
        // Live (spikes_live.md S5): synchronous, nothing queued.
        var github = new StubGitHub().On(HttpMethod.Put, $"{Repo}/pulls/1/merge-async", HttpStatusCode.BadRequest,
            """{"status":"failed","details":{"message":"Pull request head branch was modified."}}""");

        (await Queue(github).RequestMergeAsync(Target(), 1, Head, EForgeMergeMethod.Squash, null, null))
            .Should().Be(new ForgeMergeRequest(EForgeMergeState.HeadModified, null, null, "Pull request head branch was modified."));
    }

    [Fact]
    public async Task A_repeat_of_a_merged_request_answers_merged_with_the_commit()
    {
        // Live (spikes_live.md S5): repeating is safe.
        var github = new StubGitHub().On(HttpMethod.Put, $"{Repo}/pulls/1/merge-async", HttpStatusCode.OK,
            $$"""{"status":"merged","details":{"message":"Pull request is already merged.","sha":"{{MergeSha}}" } }""");

        (await Queue(github).RequestMergeAsync(Target(), 1, Head, EForgeMergeMethod.Squash, null, null))
            .Should().Be(new ForgeMergeRequest(EForgeMergeState.Merged, null, MergeSha, "Pull request is already merged."));
    }

    [Fact]
    public async Task A_request_already_pending_returns_its_id_and_says_it_is_not_certainly_ours()
    {
        // Live, 2026-12-14 (#726, S1): the answer holds the pending request's own details, and nothing about who made it.
        var github = new StubGitHub().On(HttpMethod.Put, $"{Repo}/pulls/1/merge-async", HttpStatusCode.Conflict,
            $$"""{"status":"pending","details":{"message":"A merge request already exists for this pull request.","uuid":"{{Uuid}}","merge_method":"squash","merge_action":"direct_merge","expected_head_sha":"{{Head}}","bypass_rules":false } }""");

        var request = await Queue(github).RequestMergeAsync(Target(), 1, Head, EForgeMergeMethod.Squash, null, null);

        request.State.Should().Be(EForgeMergeState.Pending);
        request.RequestId.Should().Be(Uuid);
        request.AlreadyPending.Should().BeTrue();
    }

    [Theory]
    // Live (spikes_app.md st1): rule failures arrive here, after a 202.
    [InlineData("""{"status":"failed","details":{"message":"Repository rule violations found\n\nRequired status check \"ci\" is queued.\n\n"}}""",
        EForgeMergeState.Failed, null, "Repository rule violations found\n\nRequired status check \"ci\" is queued.\n\n")]
    [InlineData("""{"status":"merged","details":{"message":"Pull request was merged.","sha":"85b3ffa3488c6c6fcffb1576054a5fec946ef318"}}""",
        EForgeMergeState.Merged, MergeSha, "Pull request was merged.")]
    public async Task The_status_of_a_request_is_polled_by_its_id(string body, EForgeMergeState state, string? sha, string message)
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/pulls/1/merge-async/{Uuid}", HttpStatusCode.OK, body);

        var status = await Queue(github).GetMergeRequestStatusAsync(Target(), 1, Uuid);

        status.Should().Be(new ForgeMergeRequest(state, null, sha, message));
        github.ApiVersions.Single().ApiVersion.Should().Be(GitHubForgeMergeQueue.MergeAsyncApiVersion);
    }

    [Fact]
    public async Task A_still_pending_poll_keeps_its_id()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/pulls/1/merge-async/{Uuid}", HttpStatusCode.OK,
            """{"status":"pending","details":{"message":"Merge request enqueued."}}""");

        (await Queue(github).GetMergeRequestStatusAsync(Target(), 1, Uuid)).RequestId.Should().Be(Uuid);
    }

    [Fact]
    public async Task An_unknown_status_word_is_never_read_as_a_merge()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/pulls/1/merge-async/{Uuid}", HttpStatusCode.OK,
            """{"status":"reticulating","details":{"message":"?"}}""");

        (await Queue(github).GetMergeRequestStatusAsync(Target(), 1, Uuid)).State.Should().Be(EForgeMergeState.Failed);
    }

    [Fact]
    public async Task A_request_id_that_is_not_one_is_refused()
        => await Throws<ArgumentException>(() => Queue(new StubGitHub()).GetMergeRequestStatusAsync(Target(), 1, "../../x"));

    // ── Linked issues (§0 D106) ──────────────────────────────────────────────────────────────────

    /// <summary>
    /// The GraphQL shape of <c>closingIssuesReferences</c> read with <c>AllPages</c> (the pull request's id and the page
    /// info beside the nodes, captured live on 2026-11-27): one issue here, one elsewhere, one closed.
    /// </summary>
    private const string ClosingIssues = """
        {"data":{"repository":{"pullRequest":{"id":"PR_kwDOAAAB","closingIssuesReferences":{"pageInfo":{"hasNextPage":false,"endCursor":"Mw"},"nodes":[
          {"number":284,"state":"OPEN","repository":{"nameWithOwner":"acme/widget"}},
          {"number":12,"state":"OPEN","repository":{"nameWithOwner":"acme/other"}},
          {"number":154,"state":"CLOSED","repository":{"nameWithOwner":"acme/widget"}}]}}}}}
        """;

    [Fact]
    public async Task Closing_issues_are_read_through_graphql_with_every_value_a_variable()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Post, "/graphql", (_, body) =>
        {
            posted = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.OK, ClosingIssues);
        });

        var issues = await Queue(github).GetClosingIssuesAsync(Target(), 518);

        issues.Should().Equal([
            new ForgeClosingIssue(284, "acme/widget", true),
            new ForgeClosingIssue(12, "acme/other", true),
            new ForgeClosingIssue(154, "acme/widget", false)]);
        using var json = JsonDocument.Parse(posted!);
        var query = json.RootElement.GetProperty("query").GetString();
        // The typed document (Octokit.GraphQL, AllPages) as sent, captured live on 2026-11-27 against #717.
        query.Should().Be("query($name:String!,$owner:String!,$number:Int!){repository(name:$name,owner:$owner){pullRequest(number:$number)"
            + "{id closingIssuesReferences(first:100){pageInfo{hasNextPage endCursor} nodes{number state repository{nameWithOwner}}}}}}");
        query.Should().NotContain("acme").And.NotContain("518");
        var variables = json.RootElement.GetProperty("variables");
        variables.GetProperty("owner").GetString().Should().Be("acme");
        variables.GetProperty("name").GetString().Should().Be("widget");
        variables.GetProperty("number").GetInt32().Should().Be(518);
    }

    [Fact]
    public async Task Closing_issues_are_read_to_the_last_page()
    {
        var posted = new List<string?>();
        var github = new StubGitHub().On(HttpMethod.Post, "/graphql", (_, body) =>
        {
            posted.Add(body);
            return StubHttpMessageHandler.Json(HttpStatusCode.OK, posted.Count == 1
                ? """
                  {"data":{"repository":{"pullRequest":{"id":"PR_kwDOAAAB","closingIssuesReferences":{"pageInfo":{"hasNextPage":true,"endCursor":"MQ"},
                   "nodes":[{"number":284,"state":"OPEN","repository":{"nameWithOwner":"acme/widget"}}]}}}}}
                  """
                : """
                  {"data":{"node":{"__typename":"PullRequest","closingIssuesReferences":{"pageInfo":{"hasNextPage":false,"endCursor":"Mg"},
                   "nodes":[{"number":285,"state":"CLOSED","repository":{"nameWithOwner":"acme/widget"}}]}}}}
                  """);
        });

        var issues = await Queue(github).GetClosingIssuesAsync(Target(), 518);

        issues.Should().Equal([new ForgeClosingIssue(284, "acme/widget", true), new ForgeClosingIssue(285, "acme/widget", false)]);
        posted.Should().HaveCount(2);
        using var next = JsonDocument.Parse(posted[1]!);
        // The next page goes by the pull request's node id and the cursor, as Octokit.GraphQL pages (the files read's twin
        // was captured live on 2026-11-27).
        next.RootElement.GetProperty("query").GetString().Should().Be(
            "query($__id:ID!,$__after:String){node(id:$__id){__typename ... on PullRequest"
            + "{closingIssuesReferences(first:100,after:$__after){pageInfo{hasNextPage endCursor} nodes{number state repository{nameWithOwner}}}}}}");
        next.RootElement.GetProperty("variables").GetProperty("__id").GetString().Should().Be("PR_kwDOAAAB");
        next.RootElement.GetProperty("variables").GetProperty("__after").GetString().Should().Be("MQ");
    }

    [Fact]
    public async Task A_pull_request_graphql_does_not_find_has_no_closing_issues()
    {
        var github = new StubGitHub().On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, """
            {"data":{"repository":{"pullRequest":null}},"errors":[{"type":"NOT_FOUND","path":["repository","pullRequest"],"message":"Could not resolve to a PullRequest with the number of 9999."}]}
            """);

        (await Queue(github).GetClosingIssuesAsync(Target(), 9999)).Should().BeEmpty();
    }

    [Fact]
    public async Task A_graphql_refusal_is_an_access_failure_and_any_other_error_is_retryable()
    {
        var refused = new StubGitHub().On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, """
            {"data":{"repository":{"pullRequest":null}},"errors":[{"type":"FORBIDDEN","path":["repository","pullRequest"],"message":"Resource not accessible by integration"}]}
            """);
        var failing = new StubGitHub().On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, """
            {"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}
            """);

        (await Throws<ForgeAccessDeniedException>(() => Queue(refused).GetClosingIssuesAsync(Target(), 518)))
            .Message.Should().Contain("Resource not accessible by integration");
        await Throws<ForgeRequestException>(() => Queue(failing).GetClosingIssuesAsync(Target(), 518));
    }

    // ── The checks a repository has seen (§11 D109) ──────────────────────────────────────────────

    /// <summary>
    /// The documented shape of <c>statusCheckRollup</c>: the default branch's head with a check run and a status, and two
    /// open pull requests, one repeating <c>build</c> and carrying the queue's own check, one with no rollup at all. The
    /// target names its type, and every paged connection carries its page info and its parent's id, as GitHub answers the
    /// typed <c>AllPages</c> document (captured live on 2026-11-27).
    /// </summary>
    private const string ReportedChecks = """
        {"data":{"repository":{"id":"R_kgDOAAAB",
          "defaultBranchRef":{"target":{"__typename":"Commit","statusCheckRollup":{"id":"SCR_head","contexts":{"pageInfo":{"hasNextPage":false,"endCursor":"Mg"},"nodes":[
            {"__typename":"CheckRun","name":"build","checkSuite":{"app":{"slug":"github-actions","databaseId":15368}}},
            {"__typename":"StatusContext","context":"ci/legacy"}]}}}},
          "pullRequests":{"pageInfo":{"hasNextPage":false,"endCursor":"Mg"},"nodes":[
            {"commits":{"nodes":[{"commit":{"statusCheckRollup":{"id":"SCR_pull","contexts":{"pageInfo":{"hasNextPage":false,"endCursor":"Mw"},"nodes":[
              {"__typename":"CheckRun","name":"build","checkSuite":{"app":{"slug":"github-actions","databaseId":15368}}},
              {"__typename":"CheckRun","name":"Merge queue","checkSuite":{"app":{"slug":"coveragedevelopment","databaseId":4574022}}},
              {"__typename":"CheckRun","name":"GitGuardian Security Checks","checkSuite":{"app":{"slug":"gitguardian","databaseId":46505}}}]}}}}]}},
            {"commits":{"nodes":[{"commit":{"statusCheckRollup":null}}]}}]}}}}
        """;

    /// <summary>The rollup selection both halves of the reported-checks document share, as sent.</summary>
    private const string RollupContexts = "contexts(first:100){pageInfo{hasNextPage endCursor} nodes{__typename ... on CheckRun"
        + "{name checkSuite{app{slug databaseId}}} ... on StatusContext{context}}}";

    [Fact]
    public async Task Reported_checks_are_read_through_one_graphql_query_with_every_value_a_variable()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Post, "/graphql", (_, body) =>
        {
            posted = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.OK, ReportedChecks);
        });

        var checks = await Queue(github).GetReportedCheckNamesAsync(Target());

        // #554: build, seen on the default branch first, is marked by the pull request that repeats it; ci/legacy reported
        // on the default branch alone, so it is not offered as a required check.
        checks.Should().Equal([
            new ForgeReportedCheck("GitGuardian Security Checks", EForgeCheckKind.CheckRun, "gitguardian", OnPullRequest: true, AppId: 46505),
            new ForgeReportedCheck("build", EForgeCheckKind.CheckRun, "github-actions", OnPullRequest: true, AppId: 15368),
            new ForgeReportedCheck("ci/legacy", EForgeCheckKind.Status, null, OnPullRequest: false)]);
        using var json = JsonDocument.Parse(posted!);
        var query = json.RootElement.GetProperty("query").GetString();
        // The typed AllPages document as sent, captured live on 2026-11-27 (34 contexts and 9 open pull requests: one request).
        const string rollup = "statusCheckRollup{id " + RollupContexts + "}";
        query.Should().Be("query($name:String!,$owner:String!){repository(name:$name,owner:$owner){id defaultBranchRef{target{__typename ... on Commit{"
            + rollup + "}}} pullRequests(states:[OPEN],first:100){pageInfo{hasNextPage endCursor} nodes{commits(last:1){nodes{commit{"
            + rollup + "}}}}}}}");
        query.Should().NotContain("acme").And.NotContain("widget");
        var variables = json.RootElement.GetProperty("variables");
        variables.GetProperty("owner").GetString().Should().Be("acme");
        variables.GetProperty("name").GetString().Should().Be("widget");
    }

    /// <summary>
    /// A rollup with more contexts than a page, and more open pull requests than a page: each next page goes by its parent's
    /// node id and the cursor (the shapes captured live on 2026-11-27 with pages of 5 contexts and 3 pull requests).
    /// </summary>
    [Fact]
    public async Task Reported_checks_are_read_to_the_last_page_of_every_connection()
    {
        var posted = new List<string>();
        var github = new StubGitHub().On(HttpMethod.Post, "/graphql", (_, body) =>
        {
            posted.Add(body!);
            var query = JsonDocument.Parse(body!).RootElement.GetProperty("query").GetString()!;
            return StubHttpMessageHandler.Json(HttpStatusCode.OK,
                query.Contains("... on StatusCheckRollup", StringComparison.Ordinal)
                    ? """
                      {"data":{"node":{"__typename":"StatusCheckRollup","contexts":{"pageInfo":{"hasNextPage":false,"endCursor":"Mg"},"nodes":[
                        {"__typename":"StatusContext","context":"ci/second-page"}]}}}}
                      """
                    : query.Contains("... on Repository", StringComparison.Ordinal)
                        ? """
                          {"data":{"node":{"__typename":"Repository","pullRequests":{"pageInfo":{"hasNextPage":false,"endCursor":"Mg"},"nodes":[
                            {"commits":{"nodes":[{"commit":{"statusCheckRollup":{"id":"SCR_pull2","contexts":{"pageInfo":{"hasNextPage":false,"endCursor":"MQ"},"nodes":[
                              {"__typename":"CheckRun","name":"lint","checkSuite":{"app":{"slug":"github-actions","databaseId":15368}}}]}}}}]}}]}}}}
                          """
                        : """
                          {"data":{"repository":{"id":"R_kgDOAAAB",
                            "defaultBranchRef":{"target":{"__typename":"Commit","statusCheckRollup":{"id":"SCR_head","contexts":{"pageInfo":{"hasNextPage":true,"endCursor":"MQ"},"nodes":[
                              {"__typename":"CheckRun","name":"build","checkSuite":{"app":{"slug":"github-actions","databaseId":15368}}}]}}}},
                            "pullRequests":{"pageInfo":{"hasNextPage":true,"endCursor":"MQ"},"nodes":[
                              {"commits":{"nodes":[{"commit":{"statusCheckRollup":{"id":"SCR_pull1","contexts":{"pageInfo":{"hasNextPage":false,"endCursor":"MQ"},"nodes":[
                                {"__typename":"CheckRun","name":"build","checkSuite":{"app":{"slug":"github-actions","databaseId":15368}}}]}}}}]}}]}}}}
                          """);
        });

        var checks = await Queue(github).GetReportedCheckNamesAsync(Target());

        checks.Should().Equal([
            new ForgeReportedCheck("build", EForgeCheckKind.CheckRun, "github-actions", OnPullRequest: true, AppId: 15368),
            new ForgeReportedCheck("ci/second-page", EForgeCheckKind.Status, null, OnPullRequest: false),
            new ForgeReportedCheck("lint", EForgeCheckKind.CheckRun, "github-actions", OnPullRequest: true, AppId: 15368)]);
        posted.Should().HaveCount(3);
        var next = posted.Skip(1).Select(body => JsonDocument.Parse(body).RootElement).ToList();
        next.Select(body => body.GetProperty("variables").GetProperty("__id").GetString())
            .Should().BeEquivalentTo(["R_kgDOAAAB", "SCR_head"]);
        next.Select(body => body.GetProperty("query").GetString()).Should().Contain(
            "query($__id:ID!,$__after:String){node(id:$__id){__typename ... on StatusCheckRollup{contexts(first:100,after:$__after)"
            + "{pageInfo{hasNextPage endCursor} nodes{__typename ... on CheckRun{name checkSuite{app{slug databaseId}}} ... on StatusContext{context}}}}}}");
    }

    [Fact]
    public async Task Reported_checks_of_a_missing_repository_are_none_and_a_refusal_is_an_access_failure()
    {
        var missing = new StubGitHub().On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, """
            {"data":{"repository":null},"errors":[{"type":"NOT_FOUND","path":["repository"],"message":"Could not resolve to a Repository."}]}
            """);
        var refused = new StubGitHub().On(HttpMethod.Post, "/graphql", HttpStatusCode.OK, """
            {"data":{"repository":null},"errors":[{"type":"FORBIDDEN","path":["repository"],"message":"Resource not accessible by integration"}]}
            """);

        (await Queue(missing).GetReportedCheckNamesAsync(Target())).Should().BeEmpty();
        await Throws<ForgeAccessDeniedException>(() => Queue(refused).GetReportedCheckNamesAsync(Target()));
    }

    [Fact]
    public async Task An_issue_is_closed_as_completed_and_then_commented()
    {
        string? patched = null, commented = null;
        var github = new StubGitHub()
            .On(HttpMethod.Patch, $"{Repo}/issues/284", (_, body) =>
            {
                patched = body;
                return StubHttpMessageHandler.Json(HttpStatusCode.OK, """{"number":284,"state":"closed","state_reason":"completed"}""");
            })
            .On(HttpMethod.Post, $"{Repo}/issues/284/comments", (_, body) =>
            {
                commented = body;
                return StubHttpMessageHandler.Json(HttpStatusCode.Created, """{"id":9001,"body":"Closed by #518 (merged by the merge queue)."}""");
            });

        (await Queue(github).CloseIssueAsync(Target(), 284, "Closed by #518 (merged by the merge queue).")).Should().BeTrue();

        github.Calls.Should().Equal([$"PATCH {Repo}/issues/284", $"POST {Repo}/issues/284/comments"], "closed first, so a retry never comments twice");
        using var close = JsonDocument.Parse(patched!);
        close.RootElement.GetProperty("state").GetString().Should().Be("closed");
        close.RootElement.GetProperty("state_reason").GetString().Should().Be("completed");
        using var comment = JsonDocument.Parse(commented!);
        comment.RootElement.GetProperty("body").GetString().Should().Be("Closed by #518 (merged by the merge queue).");
    }

    [Fact]
    public async Task An_issue_github_does_not_know_is_not_closed_nor_commented()
    {
        var gone = new StubGitHub().On(HttpMethod.Patch, $"{Repo}/issues/284", HttpStatusCode.Gone, """{"message":"This issue was deleted"}""");
        var missing = new StubGitHub();

        (await Queue(gone).CloseIssueAsync(Target(), 284, "Closed by #518 (merged by the merge queue).")).Should().BeFalse();
        (await Queue(missing).CloseIssueAsync(Target(), 284, "Closed by #518 (merged by the merge queue).")).Should().BeFalse();
        gone.Calls.Should().ContainSingle();
        missing.Calls.Should().ContainSingle();
    }

    [Fact]
    public async Task A_close_refused_names_issues_write_even_when_github_does_not()
    {
        var github = new StubGitHub().On(HttpMethod.Patch, $"{Repo}/issues/284", HttpStatusCode.Forbidden,
            """{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest/issues/issues#update-an-issue","status":"403"}""");

        (await Throws<ForgeAccessDeniedException>(() => Queue(github).CloseIssueAsync(Target(), 284, "Closed by #518 (merged by the merge queue).")))
            .RequiredPermission.Should().Be("issues=write");
        github.Calls.Should().ContainSingle("nothing is commented on an issue that was not closed");
    }

    // ── Reviews ──────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Reviews_carry_their_commit_and_reviewer()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/pulls/1/reviews?per_page=100&page=1", HttpStatusCode.OK, $$"""
            [{"id":80,"node_id":"PRR_kwDOA","user":{"login":"reviewer","id":3,"type":"User"},"body":"","state":"APPROVED",
              "commit_id":"{{Head}}","submitted_at":"2026-10-14T09:20:00Z","author_association":"OWNER"},
             {"id":81,"user":{"login":"reviewer","id":3,"type":"User"},"body":"","state":"DISMISSED","commit_id":"0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c",
              "submitted_at":"2026-10-14T09:10:00Z","author_association":"OWNER"}]
            """);

        var reviews = await Queue(github).GetReviewsAsync(Target(), 1);

        reviews.Should().HaveCount(2);
        reviews[0].Should().Be(new ForgeReview(80, "reviewer", EForgeReviewState.Approved, Head, new DateTimeOffset(2026, 10, 14, 9, 20, 0, TimeSpan.Zero)));
        reviews[1].State.Should().Be(EForgeReviewState.Dismissed);
    }

    // ── Open pull requests (the panel's queue dropdown) ─────────────────────────────────────────

    private static string OpenPull(int number, string baseRef = "main", bool draft = false, string login = "contributor")
        => $$$"""{"number":{{{number}}},"title":"Pull request {{{number}}}","state":"open","draft":{{{(draft ? "true" : "false")}}},"user":{"login":"{{{login}}}","id":7,"type":"User"},"base":{"ref":"{{{baseRef}}}","sha":"{{{Head}}}"},"head":{"ref":"feature-{{{number}}}","sha":"{{{Head}}}"}}""";

    [Fact]
    public async Task Open_pull_requests_on_a_base_are_listed_across_pages_with_their_draft_flag()
    {
        var firstPage = string.Join(",", Enumerable.Range(1, 100).Select(i => OpenPull(i, draft: i == 2)));
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/pulls?state=open&base=main&per_page=100&page=1", HttpStatusCode.OK, $"[{firstPage}]")
            .On(HttpMethod.Get, $"{Repo}/pulls?state=open&base=main&per_page=100&page=2", HttpStatusCode.OK,
                $"[{OpenPull(101, login: "dependabot[bot]")}]");

        var open = await Queue(github).ListOpenPullRequestsAsync(Target(), "main");

        open.Should().HaveCount(101, "a full page is followed by the next");
        open[0].Should().Be(new ForgeOpenPullRequest(1, "Pull request 1", "main", "contributor", false));
        open[1].IsDraft.Should().BeTrue();
        open[100].Should().Be(new ForgeOpenPullRequest(101, "Pull request 101", "main", "dependabot[bot]", false));
    }

    [Fact]
    public async Task The_base_branch_is_escaped_into_the_listing_query()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/pulls?state=open&base=release%2F2.x&per_page=100&page=1", HttpStatusCode.OK, $"[{OpenPull(5, "release/2.x")}]");

        (await Queue(github).ListOpenPullRequestsAsync(Target(), "release/2.x")).Should().ContainSingle().Which.BaseRef.Should().Be("release/2.x");
    }

    [Fact]
    public async Task A_refused_listing_of_open_pull_requests_names_the_permission()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Get, $"{Repo}/pulls?state=open&base=main&per_page=100&page=1", (_, _) => WithHeader(
                new HttpResponseMessage(HttpStatusCode.Forbidden) { Content = new StringContent("""{"message":"Resource not accessible by integration"}""") },
                "X-Accepted-GitHub-Permissions", "pull_requests=read"));

        (await Throws<ForgeAccessDeniedException>(() => Queue(github).ListOpenPullRequestsAsync(Target(), "main")))
            .RequiredPermission.Should().Be("pull_requests=read");
    }

    // ── Commits (§0 D60) ─────────────────────────────────────────────────────────────────────────

    /// <summary><c>GET /pulls/{n}/commits</c> in the documented shape: <c>commit.author</c> is what git recorded,
    /// <c>author</c> the account GitHub attributes the commit to, null for an email linked to none.</summary>
    [Fact]
    public async Task A_pull_requests_commits_carry_their_git_author_their_account_and_their_message()
    {
        var github = new StubGitHub().On(HttpMethod.Get, $"{Repo}/pulls/1/commits?per_page=100&page=1", HttpStatusCode.OK, $$"""
            [{"sha":"{{Head}}","node_id":"C_1","commit":{"author":{"name":"Pair Partner","email":"pair@example.invalid","date":"2026-10-14T09:00:00Z"},
               "committer":{"name":"Pair Partner","email":"pair@example.invalid","date":"2026-10-14T09:00:00Z"},
               "message":"Fix widgets\n\nCo-authored-by: Third Person <third@example.invalid>"},
              "author":{"login":"pair","id":5,"type":"User"},"committer":{"login":"pair","id":5,"type":"User"},"parents":[]},
             {"sha":"{{MergeSha}}","commit":{"author":{"name":"dependabot[bot]","email":"49699333+dependabot[bot]@users.noreply.github.com"},"message":"Bump widgets"},
              "author":{"login":"dependabot[bot]","id":49699333,"type":"Bot"} },
             {"sha":"0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c","commit":{"author":{"name":"Someone","email":"someone@example.invalid"},"message":"Unlinked"},
              "author":null}]
            """);

        var commits = await Queue(github).GetPullRequestCommitsAsync(Target(), 1);

        commits.Should().Equal([
            new ForgePullRequestCommit(Head, "Pair Partner", "pair@example.invalid", "pair", false, "Fix widgets\n\nCo-authored-by: Third Person <third@example.invalid>"),
            new ForgePullRequestCommit(MergeSha, "dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com", "dependabot[bot]", true, "Bump widgets"),
            new ForgePullRequestCommit("0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c", "Someone", "someone@example.invalid", null, false, "Unlinked"),
        ]);
    }

    // ── Feedback ─────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_queue_check_is_created_under_its_name_with_a_details_link()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/check-runs", (_, body) =>
        {
            posted = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.Created, $$"""
                {"id":42,"name":"Merge queue","head_sha":"{{Head}}","status":"queued","conclusion":null,"html_url":"https://github.com/acme/widget/runs/42"}
                """);
        });

        var id = await Queue(github).PublishQueueCheckAsync(Target(), Head,
            new ForgeQueueCheck(EForgeQueueCheckState.Queued, "Position 2 of 3", "Waiting for #4.", "https://coverage.example.com/github/acme/widget/queue"), null);

        id.Should().Be(42);
        using var json = JsonDocument.Parse(posted!);
        json.RootElement.GetProperty("name").GetString().Should().Be(CheckGate.QueueCheckName);
        json.RootElement.GetProperty("status").GetString().Should().Be("queued");
        json.RootElement.GetProperty("details_url").GetString().Should().Be("https://coverage.example.com/github/acme/widget/queue");
        json.RootElement.TryGetProperty("conclusion", out var conclusion).Should().BeFalse(conclusion.ToString());
        json.RootElement.TryGetProperty("actions", out var actions).Should().BeFalse(actions.ToString());
    }

    [Fact]
    public async Task A_details_link_that_is_not_https_is_refused()
        => await Throws<ArgumentException>(() => Queue(new StubGitHub()).PublishQueueCheckAsync(Target(), Head,
            new ForgeQueueCheck(EForgeQueueCheckState.Failure, "t", "s", "javascript:alert(1)"), null));

    private static ForgeQueueCheck WithButton(string title, EForgeQueueCheckState state = EForgeQueueCheckState.Neutral, ForgeQueueCheckAction? action = null)
        => new(state, title, "Queue it with the button.", null)
        {
            Actions = [action ?? ForgeQueueCheckAction.Enqueue],
            PullRequestNumber = 7,
        };

    private static void ShouldCarryTheButton(string? body, string conclusion = "neutral",
        string label = "Add to merge queue", string description = "Rebase, regenerate, check, then merge", string identifier = "mq-enqueue")
    {
        using var json = JsonDocument.Parse(body!);
        var root = json.RootElement;
        root.GetProperty("status").GetString().Should().Be("completed");
        root.GetProperty("conclusion").GetString().Should().Be(conclusion);
        root.GetProperty("external_id").GetString().Should().Be("7");
        var actions = root.GetProperty("actions");
        actions.GetArrayLength().Should().Be(1);
        actions[0].GetProperty("label").GetString().Should().Be(label);
        actions[0].GetProperty("description").GetString().Should().Be(description);
        actions[0].GetProperty("identifier").GetString().Should().Be(identifier);
    }

    /// <summary>
    /// A pull request waiting in line (§0 O32): a completed, neutral run carrying "Remove from queue", whose 17, 39 and
    /// 10 characters fit GitHub's 20, 40 and 20.
    /// </summary>
    [Fact]
    public async Task A_waiting_pull_requests_check_is_completed_with_the_remove_button()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/check-runs", (_, body) =>
        {
            posted = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.Created, $$"""
                {"id":44,"name":"Merge queue","head_sha":"{{Head}}","status":"completed","conclusion":"neutral","external_id":"7","html_url":"https://github.com/acme/widget/runs/44"}
                """);
        });

        (await Queue(github).PublishQueueCheckAsync(Target(), Head, WithButton("Queued: #2 in line", action: ForgeQueueCheckAction.Dequeue), null)).Should().Be(44);

        ShouldCarryTheButton(posted, label: "Remove from queue", description: "Take this pull request out of the queue", identifier: "mq-dequeue");
    }

    /// <summary>
    /// The "Add to merge queue" button (§0 O30) is a requested action on the completed check run (docs.github.com/rest/checks/runs),
    /// and the run's <c>external_id</c> names the pull request: GitHub lists none on the check run of a fork's commit, and
    /// the click's webhook must name one.
    /// </summary>
    [Fact]
    public async Task The_button_is_a_requested_action_and_the_pull_request_is_the_runs_external_id()
    {
        string? posted = null;
        var github = new StubGitHub().On(HttpMethod.Post, $"{Repo}/check-runs", (_, body) =>
        {
            posted = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.Created, $$"""
                {"id":43,"name":"Merge queue","head_sha":"{{Head}}","status":"completed","conclusion":"neutral","external_id":"7","html_url":"https://github.com/acme/widget/runs/43"}
                """);
        });

        (await Queue(github).PublishQueueCheckAsync(Target(), Head, WithButton("Not queued"), null)).Should().Be(43);

        ShouldCarryTheButton(posted);
    }

    /// <summary>An eviction ends its own run red (owner, 2026-10-15), and the button rides on a failure as on any conclusion.</summary>
    [Fact]
    public async Task A_run_that_ends_red_puts_the_button_on_its_own_check_run()
    {
        string? patched = null;
        var github = new StubGitHub().On(HttpMethod.Patch, $"{Repo}/check-runs/42", (_, body) =>
        {
            patched = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.OK, $$"""
                {"id":42,"name":"Merge queue","head_sha":"{{Head}}","status":"completed","conclusion":"failure","external_id":"7","html_url":"https://github.com/acme/widget/runs/42"}
                """);
        });

        (await Queue(github).PublishQueueCheckAsync(Target(), Head, WithButton("Evicted: author-push", EForgeQueueCheckState.Failure), 42)).Should().Be(42);

        ShouldCarryTheButton(patched, conclusion: "failure");
    }

    /// <summary>
    /// A run the pull request's head left behind (§0 D92) is completed through its own id: neutral, its title saying where the
    /// queue went on, and no button sent.
    /// </summary>
    [Fact]
    public async Task A_superseded_run_is_completed_neutral_through_its_own_id_without_a_button()
    {
        string? patched = null;
        var github = new StubGitHub().On(HttpMethod.Patch, $"{Repo}/check-runs/41", (_, body) =>
        {
            patched = body;
            return StubHttpMessageHandler.Json(HttpStatusCode.OK, $$"""
                {"id":41,"name":"Merge queue","head_sha":"{{Head}}","status":"completed","conclusion":"neutral","external_id":"7","html_url":"https://github.com/acme/widget/runs/41"}
                """);
        });

        (await Queue(github).PublishQueueCheckAsync(Target(), Head,
            new ForgeQueueCheck(EForgeQueueCheckState.Neutral, "Superseded: continued on 5555555", "The queue continued on commit `5555555555555555555555555555555555555555`.", null)
            { PullRequestNumber = 7 }, 41)).Should().Be(41);

        using var json = JsonDocument.Parse(patched!);
        json.RootElement.GetProperty("status").GetString().Should().Be("completed");
        json.RootElement.GetProperty("conclusion").GetString().Should().Be("neutral");
        json.RootElement.GetProperty("output").GetProperty("title").GetString().Should().Be("Superseded: continued on 5555555");
        json.RootElement.TryGetProperty("actions", out var actions).Should().BeFalse(actions.ToString());
    }

    [Theory]
    [InlineData(4, "Add to merge queue", "Rebase, regenerate, check, then merge", "mq-enqueue")]
    [InlineData(1, "Add this to the merge queue", "d", "mq-enqueue")]
    [InlineData(1, "Queue", "Rebase onto the latest base, regenerate, check", "mq-enqueue")]
    [InlineData(1, "Queue", "d", "merge-queue-enqueue-now")]
    [InlineData(1, "", "d", "mq-enqueue")]
    public async Task A_button_beyond_GitHubs_limits_is_refused_before_any_call(int count, string label, string description, string identifier)
    {
        var github = new StubGitHub();
        var check = new ForgeQueueCheck(EForgeQueueCheckState.Neutral, "t", "s", null)
        {
            Actions = [.. Enumerable.Repeat(new ForgeQueueCheckAction(label, description, identifier), count)],
        };

        await Throws<ArgumentException>(() => Queue(github).PublishQueueCheckAsync(Target(), Head, check, null));
        github.Calls.Should().BeEmpty();
    }

    [Fact]
    public async Task A_label_that_is_already_gone_is_not_an_error()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Delete, $"{Repo}/issues/1/labels/merge-queue", HttpStatusCode.NotFound,
                """{"message":"Label does not exist","documentation_url":"https://docs.github.com/rest/issues/labels#remove-a-label-from-an-issue","status":"404"}""")
            .On(HttpMethod.Post, $"{Repo}/issues/1/labels", HttpStatusCode.OK, """[{"id":1,"node_id":"LA_1","name":"merge-queue","color":"ededed","default":false}]""")
            .On(HttpMethod.Post, $"{Repo}/issues/1/comments", HttpStatusCode.Created,
                """{"id":99,"node_id":"IC_1","body":"Queued.","user":{"login":"coverage[bot]","id":5,"type":"Bot"},"html_url":"https://github.com/acme/widget/pull/1#issuecomment-99"}""");
        var queue = Queue(github);

        (await queue.RemoveLabelAsync(Target(), 1, "merge-queue")).Should().BeFalse();
        await queue.AddLabelAsync(Target(), 1, "merge-queue");
        (await queue.PostCommentAsync(Target(), 1, "Queued.")).Should().Be(99);
    }

    [Fact]
    public async Task Assignees_are_added_at_most_ten_per_call_and_a_refusal_is_an_access_failure()
    {
        string? posted = null;
        var github = new StubGitHub()
            .On(HttpMethod.Post, $"{Repo}/issues/1/assignees", (_, body) =>
            {
                posted = body;
                return StubHttpMessageHandler.Json(HttpStatusCode.Created, """{"id":1,"number":1,"title":"Backport","state":"open","assignees":[]}""");
            })
            .On(HttpMethod.Post, $"{Repo}/issues/2/assignees", HttpStatusCode.Forbidden,
                """{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}""");
        var queue = Queue(github);

        await queue.AddAssigneesAsync(Target(), 1, [.. Enumerable.Range(1, 12).Select(i => $"user{i}")]);
        var assignees = System.Text.Json.JsonDocument.Parse(posted!).RootElement.GetProperty("assignees").EnumerateArray().Select(a => a.GetString()).ToList();
        assignees.Should().Equal([.. Enumerable.Range(1, 10).Select(i => $"user{i}")]);

        await Throws<ForgeAccessDeniedException>(() => queue.AddAssigneesAsync(Target(), 2, ["octocat"]));

        // Nobody to assign: nothing is sent.
        var calls = github.Calls.Count;
        await queue.AddAssigneesAsync(Target(), 3, []);
        github.Calls.Count.Should().Be(calls);
    }

    // ── The writer's credential (O3, T9) ─────────────────────────────────────────────────────────

    private static ForgePullRequest Pull(long? headRepositoryId, string? headFullName, bool maintainerCanModify)
        => new(1, Head, "feature", headRepositoryId, "main", 910040, "main", true)
        {
            HeadRepositoryFullName = headFullName,
            MaintainerCanModify = maintainerCanModify,
        };

    /// <summary>The token the stub mints for the <paramref name="n"/>th job. A fixture value, not credential-shaped.</summary>
    private static string JobToken(int n) => $"minted-job-token-{n}";

    /// <summary>GitHub's 201 for <c>POST /app/installations/{id}/access_tokens</c>, numbering the tokens it mints; every
    /// request body is kept.</summary>
    private static StubGitHub Minting(List<string?> bodies, StubGitHub? github = null)
        => (github ?? new StubGitHub()).On(HttpMethod.Post, $"/app/installations/{InstallationId}/access_tokens", (_, body) =>
        {
            bodies.Add(body);
            return StubHttpMessageHandler.Json(HttpStatusCode.Created,
                $$"""{"token":"{{JobToken(bodies.Count)}}","expires_at":"2026-10-14T13:00:00Z","permissions":{"contents":"write","metadata":"read"},"repository_selection":"selected"}""");
        });

    private static string[] Permissions(string? body)
    {
        using var request = JsonDocument.Parse(body!);
        return [.. request.RootElement.GetProperty("permissions").EnumerateObject().Select(p => $"{p.Name}={p.Value.GetString()}")];
    }

    [Fact]
    public async Task A_same_repository_pull_request_pushes_to_the_repository()
    {
        var minted = new List<string?>();
        var github = Minting(minted);
        var push = await Queue(github).GetWriterAccessAsync(Target(), Pull(910040, "acme/widget", false), pushesWorkflowChanges: false);

        push.RefusalReason.Should().BeNull();
        push.Access!.CloneUrl.Should().Be("https://github.com/acme/widget.git");
        push.Access.PushUrl.Should().Be("https://github.com/acme/widget.git");
        push.Access.Username.Should().Be("x-access-token");
        push.Access.Password.Should().Be(JobToken(1));
        github.InstallationClients.Should().BeEmpty("the shared installation token is never fetched for the writer");
    }

    /// <summary>
    /// T9, §0 D59: every writer job gets a token of its own, minted for that job, for this one repository, with contents
    /// write only. The shared installation-wide token (every repository, every permission, cached for its hour) is never
    /// handed to the writer.
    /// </summary>
    [Fact]
    public async Task A_writer_job_gets_a_token_minted_for_it_scoped_to_the_repository()
    {
        var minted = new List<string?>();
        var github = Minting(minted);
        var queue = Queue(github);

        var first = await queue.GetWriterAccessAsync(Target(), Pull(910040, "acme/widget", false), pushesWorkflowChanges: false);
        var second = await queue.GetWriterAccessAsync(Target(), pullRequest: null, pushesWorkflowChanges: false);

        first.Access!.Password.Should().Be(JobToken(1));
        second.Access!.Password.Should().Be(JobToken(2), "never cached across jobs");
        minted.Should().HaveCount(2);
        using var request = JsonDocument.Parse(minted[0]!);
        request.RootElement.GetProperty("repository_ids").EnumerateArray().Select(id => id.GetInt64()).Should().Equal([910040L]);
        Permissions(minted[0]).Should().Equal(["contents=write"]);
        github.Calls.Should().NotContain(c => c.StartsWith("POST /app/installations") && !c.EndsWith("/access_tokens"));
    }

    [Fact]
    public async Task A_job_that_pushes_workflow_changes_asks_for_the_workflows_permission_too()
    {
        var minted = new List<string?>();
        await Queue(Minting(minted)).GetWriterAccessAsync(Target(), Pull(910040, "acme/widget", false), pushesWorkflowChanges: true);

        Permissions(minted.Single()).Should().Equal(["contents=write", "workflows=write"]);
    }

    /// <summary>GitHub: "The installation access token cannot be granted permissions that the app was not granted" (422).
    /// That is a permission the installation has not accepted, so the queue's check run links the acceptance page (O17).</summary>
    [Fact]
    public async Task A_token_the_installation_cannot_grant_is_an_access_failure_naming_the_permission()
    {
        var github = new StubGitHub().On(HttpMethod.Post, $"/app/installations/{InstallationId}/access_tokens", HttpStatusCode.UnprocessableEntity,
            """{"message":"The permissions requested are not granted to this installation.","documentation_url":"https://docs.github.com/rest/apps/apps#create-an-installation-access-token-for-an-app","status":"422"}""");

        var thrown = await Throws<ForgeAccessDeniedException>(() => Queue(github).GetWriterAccessAsync(Target(), Pull(910040, "acme/widget", false), pushesWorkflowChanges: true));

        thrown.RequiredPermission.Should().Be("workflows=write");
        thrown.Message.Should().Contain("contents=write, workflows=write");
    }

    [Fact]
    public async Task A_job_token_is_revoked_with_itself_and_a_refusal_is_only_false()
    {
        var github = new StubGitHub()
            .On(HttpMethod.Delete, "/installation/token", (_, _) => new HttpResponseMessage(HttpStatusCode.NoContent));
        var access = new ForgeWriterAccess("https://github.com/acme/widget.git", "https://github.com/acme/widget.git", "x-access-token", JobToken(1));

        (await Queue(github).RevokeWriterAccessAsync(Target(), access)).Should().BeTrue();
        github.Rest.Requests.Should().ContainSingle().Which.AuthorizationParameter.Should().Be(JobToken(1), "a token revokes itself");

        var refused = new StubGitHub().On(HttpMethod.Delete, "/installation/token", HttpStatusCode.Unauthorized,
            """{"message":"Bad credentials","documentation_url":"https://docs.github.com/rest","status":"401"}""");
        (await Queue(refused).RevokeWriterAccessAsync(Target(), access)).Should().BeFalse();
    }

    /// <summary>
    /// §0 D59, O25: a fork's publish gets a token scoped to the base repository, the access "Allow edits by maintainers"
    /// honours, with <c>workflows: write</c> exactly when the saga says its commit brings workflow files the fork's branch
    /// may lack (the base's newer ones, or since O25 the fork's own change). The request names nothing else.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_fork_that_allows_maintainer_edits_pushes_to_the_fork_with_a_token_scoped_to_the_base(bool pushesWorkflowChanges)
    {
        var minted = new List<string?>();
        var push = await Queue(Minting(minted)).GetWriterAccessAsync(Target(), Pull(777, "contributor/widget", true), pushesWorkflowChanges);

        push.Access!.CloneUrl.Should().Be("https://github.com/acme/widget.git");
        push.Access.PushUrl.Should().Be("https://github.com/contributor/widget.git");
        using var request = JsonDocument.Parse(minted.Single()!);
        request.RootElement.EnumerateObject().Select(p => p.Name).Should().Equal(["repository_ids", "permissions"]);
        request.RootElement.GetProperty("repository_ids").EnumerateArray().Select(id => id.GetInt64()).Should().Equal([910040L], "S6: the base repository's write access is what the box honours");
        Permissions(minted.Single()).Should().Equal(pushesWorkflowChanges ? ["contents=write", "workflows=write"] : ["contents=write"]);
        push.Access.ToString().Should().NotContain(JobToken(1));
    }

    [Fact]
    public async Task A_fork_that_does_not_allow_maintainer_edits_is_refused_without_a_token()
    {
        var minted = new List<string?>();
        var github = Minting(minted);
        var push = await Queue(github).GetWriterAccessAsync(Target(), Pull(777, "contributor/widget", false), pushesWorkflowChanges: false);

        push.Access.Should().BeNull();
        push.RefusalReason.Should().Contain("Allow edits by maintainers");
        minted.Should().BeEmpty();
        github.AppClients.Should().Be(0);
    }

    [Fact]
    public async Task A_deleted_fork_is_refused()
        => (await Queue(new StubGitHub()).GetWriterAccessAsync(Target(), Pull(null, null, true), pushesWorkflowChanges: false))
            .RefusalReason.Should().Contain("no longer exists");

    [Fact]
    public async Task A_fork_name_github_cannot_have_is_refused()
        => (await Queue(new StubGitHub()).GetWriterAccessAsync(Target(), Pull(777, "evil.example.com/x/../y", true), pushesWorkflowChanges: false))
            .Access.Should().BeNull();

    // ── No installation ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Without_an_installation_every_call_is_an_access_failure_and_nothing_is_sent()
    {
        var github = new StubGitHub();
        var queue = Queue(github, installationId: null);

        await Throws<ForgeAccessDeniedException>(() => queue.GetActorRoleAsync(Target(), "octocat"));
        await Throws<ForgeAccessDeniedException>(() => queue.RequestMergeAsync(Target(), 1, Head, EForgeMergeMethod.Squash, null, null));
        await Throws<ForgeAccessDeniedException>(() => queue.AddLabelAsync(Target(), 1, "merge-queue"));
        (await queue.GetWriterAccessAsync(Target(), Pull(910040, "acme/widget", false), pushesWorkflowChanges: false)).Access.Should().BeNull();
        github.Calls.Should().BeEmpty();
    }
}

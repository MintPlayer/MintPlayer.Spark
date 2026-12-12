using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Tests.MergeQueue;
using Xunit;
using static CodeCoverage.Tests.MergeQueue.MergeQueueWebhookTests;

namespace CodeCoverage.Tests.Recipients;

/// <summary>
/// The GitHub normaliser's commands and producer events other than the merge queue's: backports asked by a label added after
/// the merge and by <c>/backport</c> comment (#153 D10; the merge-time labels are in <see cref="GitHubEventsRecipientTests"/>), the dependency updater's comment commands, a published
/// release and a Dependabot alert (dependency-updates PRD §7.6, R10), and the deliveries that raise nothing.
/// </summary>
public class GitHubEventsCommandTests : CoverageTest
{
    private static string Repo => $$$"""{"id":{{{MergeQueueHarness.RepoGitHubId}}},"full_name":"acme/widget"}""";

    private static string LabeledAfterMerge(string label, string sender = "maintainer", string senderType = "User") => $$$"""
        {"action":"labeled","number":7,"pull_request":{"number":7,"merged":true},"label":{"name":"{{{label}}}"},
         "repository":{{{Repo}}},"sender":{"login":"{{{sender}}}","type":"{{{senderType}}}"}}
        """;

    private static string Comment(string body, long? id = 555) => $$$"""
        {"action":"created","issue":{"number":7,"pull_request":{"url":"https://api.github.com/repos/acme/widget/pulls/7"}},
         "comment":{{{(id is null ? "{" : $"{{\"id\":{id},")}}}"body":{{{System.Text.Json.JsonSerializer.Serialize(body)}}},"user":{"login":"maintainer"}},
         "repository":{{{Repo}}},"sender":{"login":"maintainer","type":"User"}}
        """;

    private static List<BackportRequested> Backports(RecordingMessageBus bus)
        => bus.Of<ForgeWebhookMessage<BackportRequested>>().Select(m => m.Event).ToList();

    [Fact]
    public async Task A_backport_label_added_after_the_merge_asks_now_for_a_person_only()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var person = await DeliverAsync(Services, "pull_request", LabeledAfterMerge("backport 8.x"));
        var bot = await DeliverAsync(Services, "pull_request", LabeledAfterMerge("backport 8.x", "renovate[bot]", "Bot"));
        var other = await DeliverAsync(Services, "pull_request", LabeledAfterMerge("merge-queue"));

        Backports(person).Should().ContainSingle().Which
            .Should().BeEquivalentTo(new BackportRequested(RepositoryId, 7, ["8.x"], "maintainer", EBackportSource.Label));
        bot.Messages.Should().BeEmpty("a bot's label asks for nothing, and is no queue command either");
        Backports(other).Should().BeEmpty();
        other.Of<ForgeWebhookMessage<MergeQueueCommandIssued>>().Should().ContainSingle("a non-backport label is still the queue's");
    }

    [Fact]
    public async Task A_backport_comment_asks_for_its_lines()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/backport 8.x, 9.x\nthanks"));

        Backports(bus).Should().ContainSingle().Which
            .Should().BeEquivalentTo(new BackportRequested(RepositoryId, 7, ["8.x", "9.x"], "maintainer", EBackportSource.Comment, CommentId: 555));
    }

    [Fact]
    public async Task A_backport_comment_may_ask_for_a_draft()
    {
        // #570 M8d, D7: the per-request draft.
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/backport 8.x --draft"));

        Backports(bus).Should().ContainSingle().Which
            .Should().BeEquivalentTo(new BackportRequested(RepositoryId, 7, ["8.x"], "maintainer", EBackportSource.Comment, Draft: true, CommentId: 555));
    }

    [Fact]
    public async Task A_dependency_command_is_raised_with_its_comment_and_argument()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/hold `@angular/*`"));
        var noId = await DeliverAsync(Services, "issue_comment", Comment("/approve angular", id: null));
        var bare = await DeliverAsync(Services, "issue_comment", Comment("hold `@angular/*`"));

        bus.Of<ForgeWebhookMessage<DependencyCommandIssued>>().Should().ContainSingle().Which.Event
            .Should().Be(new DependencyCommandIssued(RepositoryId, 7, 555, EDependencyCommand.Hold, "@angular/*", "maintainer"));
        noId.Messages.Should().BeEmpty("a comment without an id cannot be answered");
        bare.Of<ForgeWebhookMessage<DependencyCommandIssued>>().Should().BeEmpty("#660 G1: only the slash form is a command");
    }

    [Fact]
    public async Task Issue683_a_malformed_dependency_command_is_raised_as_malformed_so_a_writer_gets_its_usage()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/unhold"));

        bus.Of<ForgeWebhookMessage<DependencyCommandIssued>>().Should().ContainSingle().Which.Event
            .Should().Be(new DependencyCommandIssued(RepositoryId, 7, 555, EDependencyCommand.Unhold, null, "maintainer", Malformed: true));
    }

    [Fact]
    public async Task A_command_in_an_unknown_repository_is_dropped()
    {
        var store = Store;

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/backport 8.x"));

        bus.Messages.Should().BeEmpty();
    }

    private static string Release(string action, string tag, string? publishedAt, bool draft = false) => $$$"""
        {"action":"{{{action}}}","release":{"tag_name":"{{{tag}}}","name":"Acme {{{tag}}}","body":"### Fixes\n- Crash (#3)","prerelease":false,
         "draft":{{{(draft ? "true" : "false")}}},"target_commitish":"main"{{{(publishedAt is null ? "" : $",\"published_at\":\"{publishedAt}\"")}}}},
         "repository":{{{Repo}}},"sender":{"login":"maintainer","type":"User"}}
        """;

    [Fact]
    public async Task A_release_comment_asks_for_a_release_and_any_other_comment_does_not()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "issue_comment", Comment("/release dotnet-11.x Acme.Core@11.4.0"));
        var other = await DeliverAsync(Services, "issue_comment", Comment("we should /release soon"));

        var asked = bus.Of<ForgeWebhookMessage<ReleaseRequested>>().Should().ContainSingle().Which.Event;
        (asked.RepositoryId, asked.Number, asked.ActorLogin).Should().Be((RepositoryId, 7, "maintainer"));
        asked.Request.Lines.Should().Equal("dotnet-11.x");
        asked.Request.Versions.Should().Equal(new ReleaseVersionRequest("Acme.Core", "11.4.0"));
        other.Of<ForgeWebhookMessage<ReleaseRequested>>().Should().BeEmpty();
    }

    [Fact]
    public async Task A_published_release_is_raised_with_its_tag_and_time()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var published = await DeliverAsync(Services, "release", Release("published", "v2.1.0", "2026-10-30T12:00:00Z"));
        var undated = await DeliverAsync(Services, "release", Release("published", "v2.2.0", null));
        var created = await DeliverAsync(Services, "release", Release("created", "v2.3.0", null));
        var untagged = await DeliverAsync(Services, "release", Release("published", "", null));

        published.Of<ForgeWebhookMessage<ReleasePublished>>().Should().ContainSingle().Which.Event
            .Should().Be(new ReleasePublished(RepositoryId, "v2.1.0", new DateTimeOffset(2026, 10, 30, 12, 0, 0, TimeSpan.Zero),
                new ForgeReleaseNotes("Acme v2.1.0", "### Fixes\n- Crash (#3)", false, "main")));
        undated.Of<ForgeWebhookMessage<ReleasePublished>>().Should().ContainSingle().Which.Event.PublishedAt
            .Should().BeCloseTo(DateTimeOffset.UtcNow, TimeSpan.FromMinutes(1));
        created.Messages.Should().BeEmpty();
        untagged.Messages.Should().BeEmpty();
    }

    [Fact]
    public async Task An_edited_release_is_raised_with_its_notes_and_a_draft_edit_is_not()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var edited = await DeliverAsync(Services, "release", Release("edited", "v2.1.0", "2026-10-30T12:00:00Z"));
        var draft = await DeliverAsync(Services, "release", Release("edited", "v2.2.0", null, draft: true));

        edited.Of<ForgeWebhookMessage<ReleaseEdited>>().Should().ContainSingle().Which.Event
            .Should().Be(new ReleaseEdited(RepositoryId, "v2.1.0", new ForgeReleaseNotes("Acme v2.1.0", "### Fixes\n- Crash (#3)", false, "main")));
        edited.Of<ForgeWebhookMessage<ReleasePublished>>().Should().BeEmpty("an edit is no new release for the dependency updater");
        draft.Messages.Should().BeEmpty();
    }

    [Fact]
    public async Task A_release_of_an_unknown_repository_is_dropped()
    {
        var store = Store;

        var bus = await DeliverAsync(Services, "release", Release("published", "v1.0.0", null));

        bus.Messages.Should().BeEmpty();
    }

    private static string Alert(string action, string ecosystem, string name = "lodash", bool advisory = true) => $$$"""
        {"action":"{{{action}}}","alert":{"dependency":{"package":{"ecosystem":"{{{ecosystem}}}","name":"{{{name}}}"}}
         {{{(advisory ? ",\"security_advisory\":{\"ghsa_id\":\"GHSA-xxxx-yyyy-zzzz\"}" : "")}}}},
         "repository":{{{Repo}}},"sender":{"login":"maintainer","type":"User"}}
        """;

    [Theory]
    [InlineData("created", "npm", "npm")]
    [InlineData("reopened", "NuGet", "nuget")]
    [InlineData("reintroduced", "pip", "pypi")]
    [InlineData("created", "maven", "maven")]
    [InlineData("created", "composer", "composer")]
    [InlineData("created", "rubygems", "rubygems")]
    [InlineData("created", "rust", "cargo")]
    [InlineData("created", "go", "go")]
    [InlineData("created", "actions", "github-actions")]
    public async Task A_dependabot_alert_is_raised_in_the_lookup_records_words(string action, string ecosystem, string expected)
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "dependabot_alert", Alert(action, ecosystem));

        bus.Of<ForgeWebhookMessage<DependencyAlertRaised>>().Should().ContainSingle().Which.Event
            .Should().Be(new DependencyAlertRaised(RepositoryId, expected, "lodash", "GHSA-xxxx-yyyy-zzzz"));
    }

    [Fact]
    public async Task An_alert_raises_nothing_when_dismissed_unplanned_nameless_or_unknown()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var dismissed = await DeliverAsync(Services, "dependabot_alert", Alert("dismissed", "npm"));
        var unplanned = await DeliverAsync(Services, "dependabot_alert", Alert("created", "swift"));
        var nameless = await DeliverAsync(Services, "dependabot_alert", Alert("created", "npm", name: ""));
        var noAdvisory = await DeliverAsync(Services, "dependabot_alert", Alert("created", "npm", advisory: false));

        dismissed.Messages.Should().BeEmpty();
        unplanned.Messages.Should().BeEmpty();
        nameless.Messages.Should().BeEmpty();
        noAdvisory.Of<ForgeWebhookMessage<DependencyAlertRaised>>().Should().ContainSingle().Which.Event.Advisory.Should().BeNull();

        // The same alert once the database no longer holds the repository (#777: one database per case).
        using (var session = store.OpenSession())
        {
            session.Delete(typeof(Repository), MergeQueueWebhookTests.RepositoryId);
            await session.SaveChangesAsync();
        }
        (await DeliverAsync(Services, "dependabot_alert", Alert("created", "npm"))).Messages.Should().BeEmpty();
    }

    [Fact]
    public async Task An_event_type_the_normaliser_does_not_read_raises_nothing()
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        var bus = await DeliverAsync(Services, "star", $$$"""{"action":"created","repository":{{{Repo}}}}""");

        bus.Messages.Should().BeEmpty();
    }

    [Theory]
    [InlineData("""{"action":"renamed"}""", 1)]
    [InlineData("""{"action":"renamed","organization":"acme"}""", 1)]
    [InlineData("""{"action":"renamed","organization":{"login":"acme"}}""", 1)]
    [InlineData("""{"action":"renamed","organization":{"id":"x","login":"acme"}}""", 1)]
    [InlineData("""{"action":"renamed","organization":{"id":77}}""", 1)]
    [InlineData("""{"action":"renamed","organization":{"id":77,"login":"acme-renamed"}}""", 2)]
    public async Task An_organization_rename_needs_the_accounts_id_and_login(string json, long documents)
    {
        var store = Store;
        await MergeQueueWebhookTests.SeedAsync(store, busy: false);

        await DeliverAsync(Services, "organization", json);

        // The seeded repository, plus the account only a complete rename creates (the last row is the control).
        using var session = store.OpenSession();
        (await session.CountAsync(session.Query<Repository>()) + await session.CountAsync(session.Query<Account>())).Should().Be((int)documents);
    }
}

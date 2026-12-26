using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Moderation.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Moderation;

/// <summary>Removal with a statement of reasons, its one appeal, notices without an account, and their handlers.</summary>
public class ModerationRemovalTests : SparkTestDriver
{
    private const string Alice = "users/alice", Bob = "users/bob", Moderator = "users/mod";
    private const string RemovedMessage = "This was removed by a moderator.";

    private readonly DecisionLog log = new();

    private async Task<MoHost> StartAsync(Action<SparkModerationOptions>? configure = null, bool throwing = false)
    {
        var host = await MoHost.StartAsync(Database, configure, extraServices: services =>
        {
            services.AddSingleton(log);
            services.AddScoped<IModerationDecisionHandler, RecordingHandler>();
            if (throwing)
                services.AddScoped<IModerationDecisionHandler, ThrowingHandler>();
        });
        foreach (var user in new[] { Alice, Bob, Moderator })
            await host.SeedUserAsync(user);
        return host;
    }

    private static object Post(string id, object fields) => Wire.Typed(MoHost.PostTypeId, fields, id);

    private static Task<(HttpStatusCode Status, JsonElement Body)> RemoveAsync(MoHost host, string post, string ground = "spam", string? reason = "An advertisement.")
        => host.ModeratorAsync("/spark/moderation/remove", Post(post, new { ground, reason }));

    private static object Notice(string post, string? email = "reporter@example.org", bool goodFaith = true, string ground = "copyright")
        => Post(post, new { ground, explanation = "That is my song.", name = "Rita", email, goodFaith });

    private static string CaseId(string kind, string post) => $"reviewcases/{kind}/{post}";

    [Fact]
    public async Task Removal_stamps_hides_nothing_and_needs_Remove_a_known_ground_and_a_reason()
    {
        await using var host = await StartAsync();
        var post = await host.SeedPostAsync(Alice);

        (await host.SendAsync("/spark/moderation/remove", Post(post, new { ground = "spam", reason = "x" }), Bob)).Status.Should().Be(HttpStatusCode.NotFound);
        (await RemoveAsync(host, post, ground: "nonsense")).Status.Should().Be(HttpStatusCode.BadRequest);
        (await RemoveAsync(host, post, reason: " ")).Status.Should().Be(HttpStatusCode.BadRequest);
        (await host.LoadAsync<MoPost>(post))!.RemovedAt.HasValue.Should().BeFalse();

        (await RemoveAsync(host, post)).Status.Should().Be(HttpStatusCode.OK);

        (await host.LoadAsync<MoPost>(post))!.RemovedAt.Should().Be(host.Clock.Now);
        (await host.SendAsync("/spark/po/load", Post(post, new { }), Bob)).Status.Should().Be(HttpStatusCode.OK, "hiding is the application's row rules");

        var update = await host.SendAsync("/spark/po/update", MoHost.UpdateBody(post, await host.EtagAsync(post), ("Title", "again")), Alice);
        update.Status.Should().Be(HttpStatusCode.BadRequest);
        update.Body.GetRawText().Should().Contain(RemovedMessage);

        (await host.ModeratorAsync("/spark/po/update", MoHost.UpdateBody(post, await host.EtagAsync(post), ("Title", "trimmed")))).Status.Should().Be(HttpStatusCode.OK);
        (await host.LoadAsync<MoPost>(post))!.RemovedAt.Should().Be(host.Clock.Now, "the member is the framework's");

        (await host.SendAsync("/spark/po/delete", Wire.Typed(MoHost.PostTypeId, id: post, etag: await host.EtagAsync(post)), Alice))
            .Status.Should().Be(HttpStatusCode.NoContent, "the author may still delete it");
        (await host.LoadAsync<ModerationRemoval>(ModerationIds.Removal(post).Value)).Should().NotBeNull();
    }

    [Fact]
    public async Task The_statement_leaves_out_who_removed_for_the_author_and_is_refused_to_others()
    {
        await using var host = await StartAsync();
        var post = await host.SeedPostAsync(Alice);
        await RemoveAsync(host, post);

        var (status, forAuthor) = await host.SendAsync("/spark/moderation/removal", Post(post, new { }), Alice);
        var (_, forModerator) = await host.ModeratorAsync("/spark/moderation/removal", Post(post, new { }));

        status.Should().Be(HttpStatusCode.OK);
        var statement = forAuthor.GetProperty("result");
        statement.GetProperty("ground").GetString().Should().Be("spam");
        statement.GetProperty("canAppeal").GetBoolean().Should().BeTrue();
        forAuthor.GetRawText().Should().NotContain(Moderator);
        forModerator.GetProperty("result").GetProperty("removedBy").GetString().Should().Be(Moderator);
        (await host.SendAsync("/spark/moderation/removal", Post(post, new { }), Bob)).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.SendAsync("/spark/moderation/removal", Post(post, new { }), null)).Status.Should().Be(HttpStatusCode.NotFound, "this host has no sign-in, so nobody is told to use it (SparkDenial)");
    }

    [Fact]
    public async Task One_appeal_per_removal_by_the_author_only_and_a_declined_one_stays_declined()
    {
        await using var host = await StartAsync();
        var post = await host.SeedPostAsync(Alice);
        await RemoveAsync(host, post);
        var appeal = Post(post, new { text = "It is my own work." });

        (await host.SendAsync("/spark/moderation/appeal", appeal, Bob)).Status.Should().Be(HttpStatusCode.NotFound);
        (await host.SendAsync("/spark/moderation/appeal", appeal, Alice)).Status.Should().Be(HttpStatusCode.OK);
        (await host.SendAsync("/spark/moderation/appeal", appeal, Alice)).Status.Should().Be(HttpStatusCode.BadRequest);
        (await host.ModeratorAsync("/spark/moderation/case/decide", new { caseId = CaseId("appeal", post), decision = "uphold" }))
            .Status.Should().Be(HttpStatusCode.BadRequest, "an appeal has its own decision");

        (await host.ModeratorAsync("/spark/moderation/appeal/decide", Post(post, new { reason = "No." })))
            .Status.Should().Be(HttpStatusCode.BadRequest, "leaving out the decision declines nothing");
        (await host.ModeratorAsync("/spark/moderation/appeal/decide", Post(post, new { reinstate = false, reason = "It is a copy." })))
            .Status.Should().Be(HttpStatusCode.OK);
        (await host.SendAsync("/spark/moderation/appeal", appeal, Alice)).Status.Should().Be(HttpStatusCode.BadRequest);

        var removal = (await host.LoadAsync<ModerationRemoval>(ModerationIds.Removal(post).Value))!;
        removal.Status.Should().Be(ModerationRemovalStatus.AppealDeclined);
        removal.AppealDecidedBy.Should().Be(Moderator);
        (await host.LoadAsync<ReviewCase>(CaseId("appeal", post)))!.Status.Should().Be(ModerationCaseStatus.Declined);

        await host.DrainAsync();
        log.Events.Should().BeEquivalentTo([$"removed:{post}", $"appeal-declined:{post}"]);
    }

    [Fact]
    public async Task An_accepted_appeal_reinstates()
    {
        await using var host = await StartAsync();
        var post = await host.SeedPostAsync(Alice);
        await RemoveAsync(host, post);
        await host.SendAsync("/spark/moderation/appeal", Post(post, new { text = "It is mine." }), Alice);

        (await host.ModeratorAsync("/spark/moderation/appeal/decide", Post(post, new { reinstate = true, reason = "Agreed." })))
            .Status.Should().Be(HttpStatusCode.OK);

        (await host.LoadAsync<MoPost>(post))!.RemovedAt.HasValue.Should().BeFalse();
        using var scope = host.Factory.CreateScope();
        (await scope.ServiceProvider.GetRequiredService<ISparkModeration>().GetRemovalAsync(post)).Should().BeNull();
        await host.DrainAsync();
        log.Events.Should().BeEquivalentTo([$"removed:{post}", $"reinstated:{post}"]);
    }

    [Fact]
    public async Task A_notice_needs_no_account_but_a_plausible_email_and_good_faith()
    {
        await using var host = await StartAsync();
        var post = await host.SeedPostAsync(Alice);
        const string url = "/spark/moderation/notice";

        (await host.SendAsync(url, Notice(post, email: null), null)).Status.Should().Be(HttpStatusCode.BadRequest);
        (await host.SendAsync(url, Notice(post, email: "nope"), null)).Status.Should().Be(HttpStatusCode.BadRequest);
        (await host.SendAsync(url, Notice(post, goodFaith: false), null)).Status.Should().Be(HttpStatusCode.BadRequest);
        (await host.SendAsync(url, Notice(post, ground: "nonsense"), null)).Status.Should().Be(HttpStatusCode.BadRequest);

        (await host.SendAsync(url, Notice(post), null)).Status.Should().Be(HttpStatusCode.OK);
        (await host.SendAsync(url, Notice(post, email: null), Bob)).Status.Should().Be(HttpStatusCode.OK, "signed in, the e-mail may be empty");

        (await host.LoadAsync<ReviewCase>(CaseId("flag", post)))!.NoticeCount.Should().Be(2);

        var (_, forModerator) = await host.ModeratorAsync("/spark/moderation/case", new { caseId = CaseId("flag", post) });
        forModerator.GetRawText().Should().Contain("reporter@example.org");
        var (_, forAuthor) = await host.SendAsync("/spark/moderation/case", new { caseId = CaseId("flag", post) }, Alice, MoSecurity.ModeratorsName);
        forAuthor.GetRawText().Should().NotContain("reporter@example.org", "the author never learns who reported").And.Contain("That is my song.");
    }

    [Fact]
    public async Task A_hidden_target_is_refused_as_a_flag_on_it_is()
    {
        await using var host = await StartAsync();
        var hidden = await host.SeedPostAsync(Alice, "hidden");

        var flag = await host.SendAsync("/spark/moderation/flag", Post(hidden, new { reason = "x" }), Bob);
        var notice = await host.SendAsync("/spark/moderation/notice", Notice(hidden), Bob);

        notice.Status.Should().Be(flag.Status);
        notice.Body.GetRawText().Should().Be(flag.Body.GetRawText());
        (await host.SendAsync("/spark/moderation/notice", Notice(hidden), null)).Status.Should().Be(HttpStatusCode.NotFound, "this host has no sign-in, so nobody is told to use it (SparkDenial)");
    }

    [Fact]
    public async Task Removing_from_a_case_upholds_it_and_a_decided_notice_expires()
    {
        await using var host = await StartAsync(o => o.Notices.RetentionDays = 30);
        var post = await host.SeedPostAsync(Alice);
        await host.SendAsync("/spark/moderation/notice", Notice(post), null);

        (await host.ModeratorAsync("/spark/moderation/remove", Post(post, new { ground = "copyright", reason = "A copy.", caseId = CaseId("flag", post) })))
            .Status.Should().Be(HttpStatusCode.OK);

        (await host.LoadAsync<ReviewCase>(CaseId("flag", post)))!.Status.Should().Be(ModerationCaseStatus.Upheld);
        await host.DrainAsync();
        log.Events.Should().Contain($"notice-received:{post}").And.Contain($"notice-decided:{post}:upheld").And.Contain($"removed:{post}");

        using var session = host.Store.OpenSession();
        var notice = (await session.LoadAsync<ModerationNotice>(log.NoticeId!))!;
        notice.Status.Should().Be(ModerationCaseStatus.Upheld);
        session.GetExpiry(notice).Should().Be(new DateTimeOffset(host.Clock.Now.UtcDateTime.AddDays(30), TimeSpan.Zero));
    }

    [Fact]
    public async Task Notices_are_limited_per_target_and_per_network()
    {
        await using var host = await StartAsync(o =>
        {
            o.Notices.MaxPerDayPerTarget = 2;
            o.Notices.MaxPerDayPerNetwork = 3;
        });
        var first = await host.SeedPostAsync(Alice);
        var second = await host.SeedPostAsync(Alice);
        host.RemoteIp = "203.0.113.7";
        const string url = "/spark/moderation/notice";

        (await host.SendAsync(url, Notice(first), null)).Status.Should().Be(HttpStatusCode.OK);
        (await host.SendAsync(url, Notice(first), null)).Status.Should().Be(HttpStatusCode.OK);
        (await host.SendAsync(url, Notice(first), null)).Status.Should().Be(HttpStatusCode.TooManyRequests, "per target");
        (await host.SendAsync(url, Notice(second), null)).Status.Should().Be(HttpStatusCode.OK);
        (await host.SendAsync(url, Notice(second), null)).Status.Should().Be(HttpStatusCode.TooManyRequests, "per network");
    }

    [Fact]
    public async Task A_failing_handler_does_not_undo_the_decision()
    {
        await using var host = await StartAsync(throwing: true);
        var post = await host.SeedPostAsync(Alice);

        (await RemoveAsync(host, post)).Status.Should().Be(HttpStatusCode.OK);
        var drain = async () =>
        {
            // One message per handler: the failing one throws, the other is delivered by this or the next drain.
            try { await host.DrainAsync(); }
            finally { await host.DrainAsync(); }
        };

        await drain.Should().ThrowAsync<NotSupportedException>();
        (await host.LoadAsync<MoPost>(post))!.RemovedAt.HasValue.Should().BeTrue();
        log.Events.Should().Contain($"removed:{post}");
    }

    [Fact]
    public async Task EnsureMayPostAsync_stamps_throttles_and_refuses_as_the_pipeline_does()
    {
        await using var host = await StartAsync(o => o.NewAccounts.MaxPostsPerDay = 1);
        await host.SeedUserAsync("users/new", ageDays: 1);

        // A new post: stamped, and counted on the request session.
        await AsAsync(host, "users/new", async (moderation, session) =>
        {
            var post = new MoPost { Title = "raw", AuthorId = Bob, RemovedAt = host.Clock.Now };
            await moderation.EnsureMayPostAsync(post, "moposts/raw-1");
            post.AuthorId.Should().Be("users/new");
            post.PostedAt.Should().Be(host.Clock.Now);
            post.RemovedAt.HasValue.Should().BeFalse();
            await session.StoreAsync(post, "moposts/raw-1");
            await session.SaveChangesAsync();
        });
        await AsAsync(host, "users/new", async (moderation, _) =>
        {
            var act = () => moderation.EnsureMayPostAsync(new MoPost(), "moposts/raw-2");
            await act.Should().ThrowAsync<SparkThrottledException>();
        });

        // A stored post keeps its own members; a removed one is refused, also once it is deleted.
        var existing = await host.SeedPostAsync(Alice);
        await AsAsync(host, Bob, async (moderation, _) =>
        {
            var post = new MoPost { AuthorId = Bob };
            await moderation.EnsureMayPostAsync(post, existing);
            post.AuthorId.Should().Be(Alice);
        });
        await RemoveAsync(host, existing);
        await AsAsync(host, Alice, async (moderation, _) => await ShouldBeRefusedAsync(moderation, existing));
        using (SparkRawWrites.Allow())
        using (var session = host.Store.OpenSession())
        {
            session.Delete(typeof(MoPost), existing);
            await session.SaveChangesAsync();
        }
        await AsAsync(host, Alice, async (moderation, _) => await ShouldBeRefusedAsync(moderation, existing));

        // A suspended caller.
        (await host.ModeratorAsync("/spark/moderation/suspend", new { userId = Bob, days = 1 })).Status.Should().Be(HttpStatusCode.OK);
        await AsAsync(host, Bob, async (moderation, _) =>
        {
            var act = () => moderation.EnsureMayPostAsync(new MoPost(), "moposts/raw-3");
            (await act.Should().ThrowAsync<SparkValidationException>()).Which.Message.Should().Contain("suspended");
        });
    }

    private static async Task ShouldBeRefusedAsync(ISparkModeration moderation, string id)
    {
        var act = () => moderation.EnsureMayPostAsync(new MoPost(), id);
        (await act.Should().ThrowAsync<SparkValidationException>()).Which.Message.Should().Contain(RemovedMessage);
    }

    /// <summary>Runs application code as <paramref name="userId"/>, in a request scope of its own.</summary>
    private static async Task AsAsync(MoHost host, string userId, Func<ISparkModeration, ISparkSession, Task> work)
    {
        using var scope = host.Factory.CreateScope();
        var accessor = scope.ServiceProvider.GetRequiredService<IHttpContextAccessor>();
        accessor.HttpContext = new DefaultHttpContext
        {
            RequestServices = scope.ServiceProvider,
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId)], "MoTest")),
        };
        try
        {
            await work(scope.ServiceProvider.GetRequiredService<ISparkModeration>(), scope.ServiceProvider.GetRequiredService<ISparkSession>());
        }
        finally
        {
            accessor.HttpContext = null;
        }
    }

    private sealed class DecisionLog
    {
        public List<string> Events { get; } = [];
        public string? NoticeId { get; set; }
    }

    private sealed class RecordingHandler(DecisionLog log) : IModerationDecisionHandler
    {
        public Task RemovedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => Add($"removed:{removal.TargetId}");
        public Task ReinstatedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => Add($"reinstated:{removal.TargetId}");
        public Task AppealDeclinedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => Add($"appeal-declined:{removal.TargetId}");

        public Task NoticeReceivedAsync(ModerationNotice notice, CancellationToken cancellationToken)
        {
            log.NoticeId = notice.Id.Value;
            return Add($"notice-received:{notice.TargetId}");
        }

        public Task NoticeDecidedAsync(ModerationNotice notice, bool upheld, CancellationToken cancellationToken)
            => Add($"notice-decided:{notice.TargetId}:{(upheld ? "upheld" : "declined")}");

        private Task Add(string entry)
        {
            log.Events.Add(entry);
            return Task.CompletedTask;
        }
    }

    private sealed class ThrowingHandler : IModerationDecisionHandler
    {
        public Task RemovedAsync(ModerationRemoval removal, CancellationToken cancellationToken) => throw new NotSupportedException("The mail server is down.");
    }
}

using CodeCoverage.Entities;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using CodeCoverage.MergeQueue;
using CodeCoverage.Versioning.Releases;
using Microsoft.Extensions.Logging;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Cron;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;

namespace CodeCoverage.PackageVersioning;

/// <summary>
/// Look whether a repository has something to release by itself. It carries no fact a decision rests on: the check reads
/// those (docs/automatic_releases_PRD.md D4), so a late, repeated or lost message does no harm.
/// </summary>
[MessageQueue(CoverageQueues.Versioning)]
public sealed record AutomaticReleaseMessage
{
    public required string RepositoryId { get; init; }

    /// <summary>The default branch's new tip, when a push sent this; only for the first check after the setting went on.</summary>
    public string? PushedCommit { get; init; }
}

/// <summary>
/// The two webhooks that wake the check: a push to the default branch, which may have changed the setting, and a finished
/// run of the followed workflow.
/// </summary>
public partial class AutomaticReleaseEventsRecipient :
    IRecipient<ForgeWebhookMessage<BranchCommitPushed>>,
    IRecipient<ForgeWebhookMessage<ReleaseWorkflowRunCompleted>>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly IGitWriterSidecar writer;

    public async Task HandleAsync(ForgeWebhookMessage<BranchCommitPushed> message, CancellationToken cancellationToken = default)
    {
        var evt = message.Event;
        if (!writer.IsConfigured || await session.LoadAsync<Repository>(evt.RepositoryId, cancellationToken) is not { } repository
            || evt.Branch != repository.DefaultBranch || repository.Connection == RepositoryConnection.Disconnected || repository.Archived)
            return;
        await messageBus.BroadcastOnceAsync(new AutomaticReleaseMessage { RepositoryId = evt.RepositoryId, PushedCommit = evt.Sha },
            $"automatic-release:{evt.RepositoryId}:push:{evt.Sha}", cancellationToken);
    }

    public Task HandleAsync(ForgeWebhookMessage<ReleaseWorkflowRunCompleted> message, CancellationToken cancellationToken = default)
        => messageBus.BroadcastOnceAsync(new AutomaticReleaseMessage { RepositoryId = message.Event.RepositoryId },
            $"automatic-release:{message.Event.RepositoryId}:run:{message.Event.RunId}:{message.Event.RunAttempt}", cancellationToken);
}

/// <summary>
/// The hourly safety net (D4, D10). GitHub does not send a failed delivery again, and the app restarts in its own deploy,
/// in the same minutes as the build it waits for. It also tries again what failed for a reason that may pass.
/// </summary>
public partial class AutomaticReleasesCronJob : ISparkCronJob
{
    /// <summary>The most repositories one pass looks at.</summary>
    public const int MaxRepositories = 1024;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;

    /// <summary>Hourly, off the hour and away from the other jobs.</summary>
    public static string CronSchedule => "47 * * * *";

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var followed = await session.LoadStartingWithAsync<AutomaticRelease>(AutomaticRelease.Prefix, pageSize: MaxRepositories, cancellationToken: cancellationToken);
        foreach (var repositoryId in followed.Select(f => f.Repository))
            await messageBus.BroadcastAsync(new AutomaticReleaseMessage { RepositoryId = repositoryId }, cancellationToken);
    }
}

/// <summary>
/// An automatic release (<c>versioning.lines.trigger: each-commit</c>, docs/automatic_releases_PRD.md): moves the current
/// lines to the newest default-branch commit the workflow passed on, by the path of a <c>/release</c> comment, and tells
/// the pull request that brought the commit.
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item>Nobody's role is checked (D7): the setting is on the default branch, so whoever may merge there allowed it.</item>
/// <item>It says nothing when nothing changed. A promotion, a refusal and a failed release run get one comment each (D8,
/// D9): the run's actor is the App, so GitHub tells no person about it.</item>
/// <item>A failure that may pass leaves the commit unhandled, so the next check tries again; it is told once (D10).</item>
/// <item>The first check after the setting went on only notes where the default branch is. The commit that turned it on
/// releases once it is green, and it carries everything that was waiting.</item>
/// </list>
/// </remarks>
public partial class AutomaticReleaseRecipient : IRecipient<AutomaticReleaseMessage>
{
    /// <summary>The most pull requests one commit's comment goes to; a commit is normally one merged pull request.</summary>
    public const int MaxPullRequests = 5;

    /// <summary>How long a promotion waits for its release run to finish before it is let go.</summary>
    public static readonly TimeSpan RunPatience = TimeSpan.FromDays(1);

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IForgeIntegrationResolver integrations;
    [Inject] private readonly IEnumerable<IForgeVersioning> forges;
    [Inject] private readonly IEnumerable<IForgeMergeQueue> queues;
    [Inject] private readonly ILinePromotions promotions;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly ILogger<AutomaticReleaseRecipient> logger;

    public async Task HandleAsync(AutomaticReleaseMessage message, CancellationToken cancellationToken = default)
    {
        var repository = await session.LoadAsync<Repository>(message.RepositoryId, cancellationToken);
        if (repository is null)
        {
            session.Delete(typeof(AutomaticRelease), AutomaticRelease.DocumentId(message.RepositoryId));
            await session.SaveChangesAsync(cancellationToken);
            return;
        }
        if (repository.Connection == RepositoryConnection.Disconnected || repository.Archived
            || repository.DefaultBranch is not { } defaultBranch
            || forges.FirstOrDefault(f => f.Provider == repository.Provider) is not { } forge
            || queues.FirstOrDefault(q => q.Provider == repository.Provider) is not { } git)
            return;

        try
        {
            if (await CheckAsync(repository, git, defaultBranch, message.PushedCommit, cancellationToken) is { } state)
                await PostAsync(repository, forge, defaultBranch, state, cancellationToken);
        }
        catch (ForgeAccessDeniedException ex)
        {
            logger.LogWarning(ex, "Automatic release: missing permission {Permission} on {Repository}", ex.RequiredPermission, repository.FullName);
        }
        catch (ForgeRequestException ex) when (ForgeRateLimitedException.Find(ex) is null)
        {
            logger.LogWarning(ex, "Automatic release: the check of {Repository} failed; the hourly one looks again", repository.FullName);
        }
    }

    /// <summary>Does what is open and saves it; null when the repository does not release by itself.</summary>
    private async Task<AutomaticRelease?> CheckAsync(Repository repository, IForgeMergeQueue git, string defaultBranch, string? pushed, CancellationToken cancellationToken)
    {
        var id = AutomaticRelease.DocumentId(repository.Id.Value);
        var state = await session.LoadAsync<AutomaticRelease>(id, cancellationToken);
        var parsed = VersioningYml.Parse(await integrations.For(repository).GetFileContentAsync(repository, defaultBranch, CoverageYml.FileName, cancellationToken));
        if (parsed.Errors.Count > 0)
        {
            // A section that cannot be used says nothing about the setting, so what is known stays.
            if (state is not null)
                logger.LogWarning("Automatic release: {Repository} releases nothing while its versioning section is invalid: {Errors}", repository.FullName, string.Join(" ", parsed.Errors));
            return null;
        }
        if (parsed.Config is not { EffectiveLines: { } pattern, Lines: { PromotesAutomatically: true, Workflow: { } workflow } } config)
        {
            if (state is null) return null;
            session.Delete(state);
            await session.SaveChangesAsync(cancellationToken);
            return null;
        }

        var green = ReleaseRecipient.Green(await git.ListWorkflowRunsAsync(repository, workflow, defaultBranch, cancellationToken), null);
        if (state is null)
        {
            state = new AutomaticRelease
            {
                Id = Id<AutomaticRelease>.FromTrusted(id), Repository = repository.Id.Value,
                HandledCommit = green?.HeadSha == pushed ? null : green?.HeadSha,
            };
            await session.StoreAsync(state, id, cancellationToken);
        }
        state.Workflow = workflow;

        await SettleAsync(repository, git, state, cancellationToken);
        if (green is not null && green.HeadSha != state.HandledCommit)
            await PromoteAsync(repository, git, defaultBranch, config, pattern, workflow, green, state, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return state;
    }

    private async Task PromoteAsync(Repository repository, IForgeMergeQueue git, string defaultBranch, VersioningConfig config, ReleaseLinePattern pattern,
        string workflow, ForgeWorkflowRun green, AutomaticRelease state, CancellationToken cancellationToken)
    {
        var current = pattern.CurrentLines(await git.ListBranchesAsync(repository, SupportedLines.BranchPrefix(pattern), cancellationToken));
        if (current.Count == 0)
        {
            state.HandledCommit = green.HeadSha;
            return;
        }

        var promotion = await AskAsync(new LinePromotionRequest(repository, git, defaultBranch, config, green, current, OnlyIfChanged: true, [], Actor: null), cancellationToken);
        if (promotion.Result is not { Outcome: GitWriterPromoteResult.Promoted } result)
        {
            var final = promotion.Result?.Reason == GitWriterPromoteResult.Unplannable;
            if (final) state.HandledCommit = green.HeadSha;
            if (state.FailedCommit == green.HeadSha) return;
            state.FailedCommit = green.HeadSha;
            var reason = promotion.Failure ?? $"{promotion.Result?.Reason ?? "unknown"}: {promotion.Result?.Detail}".TrimEnd(' ', ':', '.');
            Report(state, green.HeadSha, trouble: true, $"The automatic release of {Link(repository, green.HeadSha)} could not run ({reason}). "
                + (final ? "" : "It is tried again every hour. ") + $"The next commit that passes `{workflow}` carries these changes too, and `/release` starts a release at once.");
            return;
        }

        var lines = result.Lines ?? [];
        var now = time.GetUtcNow().UtcDateTime;
        foreach (var line in lines.Where(l => l.Outcome == GitWriterPromoteLineResult.Promoted))
            state.Promotions.Add(new AutomaticReleasePromotion { Branch = line.Branch, Commit = line.Commit, Source = green.HeadSha, AtUtc = now });
        // A line that moved under the promotion is looked at again; the others then hold the commit already.
        if (!lines.Any(l => l.Outcome == GitWriterPromoteLineResult.Moved)) state.HandledCommit = green.HeadSha;

        var told = lines.Where(l => l.Outcome is not (GitWriterPromoteLineResult.Contained or GitWriterPromoteLineResult.Unchanged or GitWriterPromoteLineResult.Moved)).ToList();
        if (told.Count > 0 || result.Unplaced is { Count: > 0 })
            Report(state, green.HeadSha, trouble: told.Any(l => l.Outcome != GitWriterPromoteLineResult.Promoted),
                ReleaseRecipient.Report(repository, defaultBranch, workflow, green, [], result with { Lines = told }));
    }

    /// <summary>The promotion, with a forge's refusal as a failure like the others (D10).</summary>
    private async Task<LinePromotion> AskAsync(LinePromotionRequest request, CancellationToken cancellationToken)
    {
        try
        {
            return await promotions.PromoteAsync(request, cancellationToken);
        }
        catch (ForgeAccessDeniedException ex)
        {
            logger.LogWarning(ex, "Automatic release: missing permission {Permission} on {Repository}", ex.RequiredPermission, request.Repository.FullName);
            return new(null, $"the App is missing the {ex.RequiredPermission} permission");
        }
        catch (ForgeRequestException ex) when (ForgeRateLimitedException.Find(ex) is null)
        {
            logger.LogWarning(ex, "Automatic release of {Repository} failed", request.Repository.FullName);
            return new(null, "the forge answered an error");
        }
    }

    /// <summary>D9: lets go of the promotions whose release run finished, and reports the ones that failed.</summary>
    private async Task SettleAsync(Repository repository, IForgeMergeQueue git, AutomaticRelease state, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow().UtcDateTime;
        foreach (var line in state.Promotions.GroupBy(p => p.Branch, StringComparer.Ordinal).Select(g => g.ToList()).ToList())
        {
            var runs = await git.ListWorkflowRunsAsync(repository, state.Workflow, line[0].Branch, cancellationToken);
            foreach (var promotion in line)
            {
                var run = runs.FirstOrDefault(r => !r.Foreign && r.HeadSha == promotion.Commit);
                if (run is not { IsCompleted: true })
                {
                    if (now - promotion.AtUtc <= RunPatience) continue;
                    logger.LogWarning("Automatic release: {Branch} of {Repository} has no finished release run for {Commit}", promotion.Branch, repository.FullName, promotion.Commit);
                }
                state.Promotions.Remove(promotion);
                if (run is not { IsCompleted: true } || run.Conclusion is "success" or "skipped" or "neutral") continue;
                // A waiting run is cancelled when a newer promotion's run takes its place; that one carries its changes.
                if (run.Conclusion == "cancelled" && line.Any(p => p.AtUtc > promotion.AtUtc)) continue;
                var how = run.Conclusion == "cancelled" ? "was cancelled" : "failed";
                Report(state, promotion.Source, trouble: true, $"The release run of `{promotion.Branch}` for {Link(repository, promotion.Source)} {how}"
                    + (run.HtmlUrl is { Length: > 0 } url ? $" ([the run]({url}))" : "")
                    + ", so some of its packages may not be published. Running its failed jobs again publishes what is missing, and so does the line's next release.");
            }
        }
    }

    private static string Link(Repository repository, string sha) => $"[{sha[..12]}](https://github.com/{repository.FullName}/commit/{sha})";

    private static void Report(AutomaticRelease state, string commit, bool trouble, string text)
        => state.Reports.Add(new AutomaticReleaseReport { Commit = commit, Trouble = trouble, Text = text });

    /// <summary>
    /// Posts what was decided (D8): on the merged pull requests of the commit, or on the commit itself when it has none and
    /// something went wrong. A comment the forge refuses is dropped; only a rate limit keeps it for the next delivery.
    /// </summary>
    private async Task PostAsync(Repository repository, IForgeVersioning forge, string defaultBranch, AutomaticRelease state, CancellationToken cancellationToken)
    {
        foreach (var report in state.Reports.ToList())
        {
            try
            {
                var pulls = await forge.MergedPullRequestsAsync(repository, report.Commit, defaultBranch, cancellationToken);
                foreach (var number in pulls.Take(MaxPullRequests))
                    await forge.CommentAsync(repository, number, report.Text, cancellationToken);
                if (pulls.Count == 0 && report.Trouble)
                    await forge.CommentOnCommitAsync(repository, report.Commit, report.Text, cancellationToken);
            }
            catch (Exception ex) when (ex is ForgeAccessDeniedException || ex is ForgeRequestException && ForgeRateLimitedException.Find(ex) is null)
            {
                logger.LogWarning(ex, "Automatic release: could not comment on {Commit} in {Repository}: {Text}", report.Commit, repository.FullName, report.Text);
            }
            state.Reports.Remove(report);
            await session.SaveChangesAsync(cancellationToken);
        }
    }
}

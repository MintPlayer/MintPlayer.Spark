using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;
using System.Globalization;
using System.Text.RegularExpressions;
using CodeCoverage.Commands;
using CodeCoverage.CommitGraph;
using CodeCoverage.Entities;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using CodeCoverage.Formatting;
using CodeCoverage.Git.MergeQueue;
using CodeCoverage.LookupReferences;
using CodeCoverage.WorkflowHooks;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Logging;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using QueueDocument = CodeCoverage.Entities.MergeQueue;

namespace CodeCoverage.MergeQueue;

/// <summary>The merge queue's saga (merge-queue PRD §5.1, §5.5, O20): what each step and each signal does.</summary>
public interface IMergeQueueEngine
{
    Task HandleSignalAsync(MergeQueueSignalMessage signal, CancellationToken cancellationToken = default);

    Task HandleStepAsync(MergeQueueStepMessage step, CancellationToken cancellationToken = default);
}

/// <summary>
/// The saga. Every handler loads the queue state, does at most one git-writer job (≤ 240 s, under the 5-minute claim),
/// changes the state and queues its next step through the outbox in the same <c>SaveChanges</c>.
/// </summary>
/// <remarks>
/// <para>
/// <b>Serial by construction (D11).</b> Steps and signals share one messaging lane (<see cref="CoverageQueues.MergeQueue"/>),
/// so no two handlers ever change a queue at once; the session also runs with optimistic concurrency, so a second host
/// would fail its save rather than interleave.
/// </para>
/// <para>
/// <b>Decisions live here, facts in the forge.</b> <see cref="IForgeMergeQueue"/> answers roles, rules, checks and runs;
/// O9's <c>write</c> floor, O11's approval floor, O12's gate, D8/D16's rules check, O18's warnings and O22's bypass role are
/// this class's, and <see cref="MergeQueueWorkflowGuard"/> decides the dispatch (§0 D63).
/// </para>
/// <para>
/// <b>Failures.</b> A forge or writer failure that may pass (5xx, rate limit, writer busy) re-runs the same step later,
/// with backoff, up to <see cref="MaxTransientRetries"/> times, then evicts. A refused permission evicts at once with the
/// "accept the new permissions" link (O17), and so does a request the git writer refuses (§0 D57), which would be refused
/// again. Everything the queue acts on (a conflict, a stale head, a failed run) is a typed outcome, never an exception.
/// </para>
/// </remarks>
[Register(typeof(IMergeQueueEngine), ServiceLifetime.Scoped)]
public partial class MergeQueueEngine : IMergeQueueEngine
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IForgeIntegrationResolver forges;
    [Inject] private readonly IEnumerable<IForgeMergeQueue> forgeQueues;
    [Inject] private readonly IEnumerable<IForgeInstallationPermissions> permissionSources;
    [Inject] private readonly IGitWriterSidecar writer;
    [Inject] private readonly PackageVersioning.IBackportTrialPicks trialPicks;
    [Inject] private readonly PackageVersioning.IBackportAttention attention;
    [Inject] private readonly IMessageOutbox outbox;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly IOptions<MergeQueueOptions> options;
    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly ICommandLifecycle commands;
    [Inject] private readonly ILogger<MergeQueueEngine> logger;

    /// <summary>
    /// The command endings this handler decided (#660 G3), told only once its save went through: a save that loses to a
    /// concurrent write reruns the handler, and must not have reacted 🎉 on a merge it then never recorded.
    /// </summary>
    private readonly List<Func<CancellationToken, Task>> afterSave = [];
    /// <summary>Dispatch, correlation, waiting, provenance, the fork guard, artifacts and writer tokens (dependency-updates PRD N1).</summary>
    [Inject] private readonly IWorkflowHook hook;
    /// <summary>#691 D41: queued, merged and removed go to the repository account's webhooks, saved with the transition.</summary>
    [Inject] private readonly Webhooks.CoverageWebhookPublisher webhooks;
    /// <summary>#714 Dec5, Dec11: drift and the summary-job offer, written down for the managers' bell, saved with the step.</summary>
    [Inject] private readonly IRulesetNotices notices;

    /// <summary>Retries of a step after a transient failure; the failure after the last retry evicts (§0 D58).</summary>
    public const int MaxTransientRetries = 6;
    public const int MaxPrepareAttempts = 5;
    public const int MaxMergePolls = 40;
    internal static readonly TimeSpan RunPollInterval = WorkflowHook.RunPollInterval;

    /// <summary>What the regenerate runs are called in the entry's history.</summary>
    private const string RegeneratePurpose = "regenerate";
    internal static readonly TimeSpan ChecksPollInterval = TimeSpan.FromMinutes(2);
    internal static readonly TimeSpan HeadModifiedRetryDelay = TimeSpan.FromSeconds(15);

    private DateTime Now => time.GetUtcNow().UtcDateTime;
    private static DateTimeOffset Utc(DateTime utc) => new(DateTime.SpecifyKind(utc, DateTimeKind.Utc));

    /// <summary>What every handler works with: the repository, its forge's two seams and its queue document.</summary>
    private sealed record Context(Repository Repository, Account? Account, IForgeIntegration Forge, IForgeMergeQueue Queue, QueueDocument Document);

    // ═══ Signals ═════════════════════════════════════════════════════════════════════════════════════

    public async Task HandleSignalAsync(MergeQueueSignalMessage signal, CancellationToken cancellationToken = default)
    {
        // Writes: what the obsolete UseOptimisticConcurrency = true maps to (RavenDB 7.2, §0 D74).
        session.OptimisticConcurrency = true;
        var ct = cancellationToken;

        if (signal.Kind == EMergeQueueSignal.Command)
        {
            if (signal.Number is not { } number || string.IsNullOrEmpty(signal.Actor) || signal.Command is not { } command) return;
            // #660: a /queue or /dequeue comment is a command (👀 now). Its log is the run's (G7), so none is opened here.
            var invocation = signal.CommentId is not null && await session.LoadAsync<Repository>(signal.RepositoryId, ct) is { } commented
                ? await commands.BeginAsync(commented, number, signal.CommentId, command == EMergeQueueCommand.Enqueue ? "/queue" : "/dequeue", signal.Actor, ct)
                : null;
            if (await LoadContextAsync(signal.RepositoryId, create: command == EMergeQueueCommand.Enqueue, ct) is not { } commandContext)
            {
                await (command == EMergeQueueCommand.Enqueue
                    ? commands.FinishAsync(invocation, ECommandOutcome.Refused, "This repository's forge has no merge queue support.", ct)
                    : commands.FinishAsync(invocation, ECommandOutcome.NoChange, "The merge queue holds nothing in this repository.", ct));
                return;
            }
            var source = signal.Source ?? EMergeQueueCommandSource.Comment;
            if (command == EMergeQueueCommand.Enqueue)
                await EnqueueAsync(commandContext, number, signal.Actor, source, signal.Label, ct, invocation);
            else
                await DequeueAsync(commandContext, number, signal.Actor, source, signal.Label, ct, invocation);
            await SaveAsync(ct);
            return;
        }

        if (signal.Kind == EMergeQueueSignal.Offer)
        {
            // Writes the check and its id for the coverage comment (§0 O32), and no queue document: a repository whose queue
            // never held anything gets none.
            if (signal.Number is { } offered && await LoadContextAsync(signal.RepositoryId, create: false, ct, orUnsaved: true) is { } offerContext)
            {
                await OfferAsync(offerContext, offered, besides: null, ct);
                await SaveAsync(ct);
            }
            return;
        }

        // A review of a pull request that is not queued may queue a backport the App opened, like a command would, so the
        // repository may have no queue document yet. It is stored only when the backport is queued.
        if (signal.Kind == EMergeQueueSignal.Reviewed && signal.Number is { } approvedNumber && await LoadActiveAsync(signal.RepositoryId, approvedNumber, ct) is null)
        {
            if (await LoadContextAsync(signal.RepositoryId, create: false, ct, orUnsaved: true) is { } approvalContext)
            {
                await QueueApprovedBackportAsync(approvalContext, approvedNumber, ct);
                await SaveAsync(ct);
            }
            return;
        }

        if (await LoadContextAsync(signal.RepositoryId, create: false, ct) is not { } context) return;
        // #660 G11: a signal about one pull request writes to its run's log (the session hands the switch the same entry).
        await using var runLog = signal.Number is { } signalled ? OpenRunLog(await LoadActiveAsync(signal.RepositoryId, signalled, ct)) : null;

        switch (signal.Kind)
        {
            case EMergeQueueSignal.HeadPushed when signal.Number is { } number && signal.Sha is { } sha:
                if (await LoadActiveAsync(signal.RepositoryId, number, ct) is not { } pushed || pushed.KnownShas.Contains(sha, StringComparer.OrdinalIgnoreCase))
                    break;
                if (pushed.State == EMergeQueueEntryState.Publishing)
                {
                    // §0 D52: while publishing, a head the queue does not know may still be its own commit, pushed by a
                    // publish whose answer never arrived (the app died before saving it, or the response was lost). The
                    // writer can tell, by the same criteria as its retried publish; only its "branch moved" evicts.
                    pushed.Note(Now, $"the branch moved to {Short(sha)} while publishing; asking the writer whether that is the queue's own commit");
                    await GuardedAsync(context, pushed, EMergeQueueStep.Publish, () => PublishAsync(context, pushed, ct), ct);
                    break;
                }
                // Segment C: on a release line the App's backports keep their place; a push is the fix the line waits for.
                if (await HoldsAsync(context, pushed, ct))
                {
                    await ResumeAsync(context, pushed, sha, ct);
                    break;
                }
                // T3. No PRD id in what people read (§0 D72): the eviction message goes on the check run and in a comment.
                await EvictAsync(context, pushed, "author-push",
                    $"The pull request's branch moved to `{sha}`, a commit the queue did not write. The queue merges only the commit that was queued: queue it again to merge the new one.", ct: ct);
                break;

            case EMergeQueueSignal.Closed when signal.Number is { } number:
                if (await LoadActiveAsync(signal.RepositoryId, number, ct) is { } closed)
                    await EndAsync(context, closed, EMergeQueueEntryState.Dequeued, "The pull request was closed.", ct);
                break;

            case EMergeQueueSignal.Merged when signal.Number is { } number:
                if (await LoadActiveAsync(signal.RepositoryId, number, ct) is { } merged)
                {
                    // §0 D94: the event often beats the poll, so its merge commit is the one the entry records.
                    if (merged.State == EMergeQueueEntryState.Merging)
                        await CompleteAsync(context, merged, signal.Sha, ct);
                    else
                        await EndAsync(context, merged, EMergeQueueEntryState.Dequeued, "The pull request was merged outside the queue.", ct);
                }
                break;

            case EMergeQueueSignal.BranchPushed when signal.Branch is { } branch && signal.Sha is { } baseSha:
                foreach (var entry in await LoadCurrentEntriesAsync(context, ct))
                {
                    if (entry.BaseBranch != branch || entry.BaseSha is null || string.Equals(entry.BaseSha, baseSha, StringComparison.OrdinalIgnoreCase)) continue;
                    // O20 / §5.1: a base that moves while the run waits sends it back to prepare; it is not the PR's fault.
                    // A held backport tries again too: what it was checked against, or conflicted with, is gone.
                    if (entry.State is EMergeQueueEntryState.Regenerating or EMergeQueueEntryState.AwaitingChecks)
                        await RestartAsync(context, entry, $"{branch} moved to {Short(baseSha)}; rebasing again.", ct);
                    else if (entry.State == EMergeQueueEntryState.Held)
                    {
                        await LeaveHoldAsync(context, entry, ct);
                        entry.PrepareAttempts = 0;
                        // As ResumeAsync: the hold's reason no longer applies to the new run.
                        entry.EvictionReason = null;
                        entry.EvictionMessage = null;
                        entry.EvictionPaths = [];
                        await RestartAsync(context, entry, $"{branch} moved to {Short(baseSha)}; trying the held backport again.", ct);
                    }
                }
                break;

            case EMergeQueueSignal.RunCompleted when signal.RunId is { } runId:
                foreach (var entry in await LoadCurrentEntriesAsync(context, ct))
                    if (entry.State == EMergeQueueEntryState.Regenerating && entry.PendingDispatch()?.RunId == runId)
                        await GuardedAsync(context, entry, EMergeQueueStep.PollRun, () => OnRunAsync(context, entry, fromPoll: false, ct), ct);
                break;

            case EMergeQueueSignal.ChecksChanged when signal.Sha is { } checkedSha:
                foreach (var entry in await LoadCurrentEntriesAsync(context, ct))
                {
                    if (!string.Equals(entry.FinalSha, checkedSha, StringComparison.OrdinalIgnoreCase)) continue;
                    if (entry.State == EMergeQueueEntryState.AwaitingChecks)
                        await GuardedAsync(context, entry, EMergeQueueStep.PollChecks, () => EvaluateChecksAsync(context, entry, fromPoll: false, ct), ct);
                    else if (entry.State == EMergeQueueEntryState.Held)
                        await ResumeOnGreenAsync(context, entry, ct);
                }
                break;

            case EMergeQueueSignal.Reviewed when signal.Number is { } number:
                if (await LoadActiveAsync(signal.RepositoryId, number, ct) is { State: EMergeQueueEntryState.AwaitingChecks } reviewed)
                    await GuardedAsync(context, reviewed, EMergeQueueStep.PollChecks, () => EvaluateChecksAsync(context, reviewed, fromPoll: false, ct), ct);
                break;
        }

        await SaveAsync(ct);
    }

    // ═══ Steps ═══════════════════════════════════════════════════════════════════════════════════════

    public async Task HandleStepAsync(MergeQueueStepMessage step, CancellationToken cancellationToken = default)
    {
        session.OptimisticConcurrency = true;
        var ct = cancellationToken;

        var entry = await session.LoadAsync<MergeQueueEntry>(step.EntryId, ct);
        if (entry is null) return;
        entry.UpgradeLegacyDispatch();
        if (await LoadContextAsync(entry.Repository, create: false, ct) is not { } context) return;

        if (step.Step == EMergeQueueStep.Cleanup)
        {
            await CleanupAsync(context, entry, step, ct);
            await SaveAsync(ct);
            return;
        }
        if (step.Step == EMergeQueueStep.CancelRun)
        {
            await CancelRunAsync(context, entry, step, ct);
            await SaveAsync(ct);
            return;
        }
        if (step.Step == EMergeQueueStep.CloseIssues)
        {
            await CloseLinkedIssuesAsync(context, entry, step, ct);
            await SaveAsync(ct);
            return;
        }

        // Idempotency: a step for another run, or for a state this run has left, is a no-op.
        if (entry.Run != step.Run || entry.Generation != step.Generation || !Expects(step.Step, entry.State))
        {
            logger.LogDebug("Merge queue: ignoring {Step} for {Entry} (run {Run} gen {Generation}; entry is run {EntryRun} gen {EntryGeneration}, {State})",
                step.Step, entry.Id, step.Run, step.Generation, entry.Run, entry.Generation, entry.State);
            return;
        }
        // #660 G11: what this step does goes into the run's log.
        await using var runLog = OpenRunLog(entry);

        await GuardedAsync(context, entry, step.Step, step.Step switch
        {
            EMergeQueueStep.Start => () => StartAsync(context, entry, ct),
            EMergeQueueStep.ResetQueueBranch => () => ResetQueueBranchAsync(context, entry, ct),
            EMergeQueueStep.Dispatch => () => DispatchAsync(context, entry, ct),
            EMergeQueueStep.PollRun => () => OnRunAsync(context, entry, fromPoll: true, ct),
            EMergeQueueStep.Publish => () => PublishAsync(context, entry, ct),
            EMergeQueueStep.PollChecks => () => EvaluateChecksAsync(context, entry, fromPoll: true, ct),
            EMergeQueueStep.Merge => () => MergeAsync(context, entry, ct),
            EMergeQueueStep.PollMerge => () => PollMergeAsync(context, entry, ct),
            EMergeQueueStep.Timeout => () => TimeoutAsync(context, entry, ct),
            EMergeQueueStep.HeldReminder => () => RemindAsync(context, entry, ct),
            _ => () => Task.CompletedTask,
        }, ct);

        await SaveAsync(ct);
    }

    private static bool Expects(EMergeQueueStep step, EMergeQueueEntryState state) => step switch
    {
        EMergeQueueStep.Start or EMergeQueueStep.ResetQueueBranch or EMergeQueueStep.Dispatch => state == EMergeQueueEntryState.Preparing,
        EMergeQueueStep.PollRun => state == EMergeQueueEntryState.Regenerating,
        EMergeQueueStep.Publish => state == EMergeQueueEntryState.Publishing,
        EMergeQueueStep.PollChecks => state == EMergeQueueEntryState.AwaitingChecks,
        EMergeQueueStep.Merge or EMergeQueueStep.PollMerge => state == EMergeQueueEntryState.Merging,
        EMergeQueueStep.Timeout => state is EMergeQueueEntryState.Regenerating or EMergeQueueEntryState.AwaitingChecks,
        EMergeQueueStep.HeldReminder => state == EMergeQueueEntryState.Held,
        _ => false,
    };

    // ═══ Enqueue and dequeue (O8, O9, O11, D8, D16, O18, T1, T2) ═══════════════════════════════════

    /// <param name="invocation">The <c>/queue</c> comment's command (#660), when a comment asked: it gets 🚀 when the run
    /// starts and the run's end reacts on it (G3).</param>
    private async Task EnqueueAsync(Context context, int number, string actor, EMergeQueueCommandSource source, string? label, CancellationToken ct,
        string? invocation = null)
    {
        var repository = context.Repository;
        var id = MergeQueueEntry.DocumentId(repository.Id.Value, number);
        var entry = await session.LoadAsync<MergeQueueEntry>(id, ct);

        // A replayed label or a second /queue for a pull request already in the queue changes nothing.
        if (entry is not null && !entry.State.IsTerminal())
        {
            logger.LogDebug("Merge queue: #{Number} in {Repository} is already queued (run {Run})", number, repository.FullName, entry.Run);
            if (invocation is null) return;
            // The same comment again (a redelivery after the run was saved): the run it started is still going.
            var run = entry.Run.ToString(CultureInfo.InvariantCulture);
            afterSave.Add(token => invocation == entry.CommandInvocation
                ? commands.StartedAsync(invocation, $"Queued as run {run}.", mergeQueueRun: run, cancellationToken: token)
                : commands.FinishAsync(invocation, ECommandOutcome.NoChange, $"#{number} is in the queue already (run {run}).", token));
            return;
        }

        // O16: the queue's configuration comes from the DEFAULT branch, never from the pull request's base.
        var defaultBranch = repository.DefaultBranch;
        var yml = defaultBranch is null ? null : await context.Forge.GetFileContentAsync(repository, defaultBranch, CoverageYml.FileName, ct);
        var parsed = MergeQueueYml.Parse(yml, defaultBranch ?? "main");
        // D-O16: every read of the default branch's coverage.yml records what it says about the queue for the repository page.
        if (defaultBranch is not null)
            Dependencies.Lifecycle.DependencyFileMergeQueue.Record(session, repository.Id.Value, yml, defaultBranch);

        // A label speaks only when it is the configured one, on a repository that turned the queue on. Anything else is
        // somebody else's label and is ignored without a word; a comment or the button always gets an answer.
        if (source == EMergeQueueCommandSource.Label)
        {
            if (!string.Equals(label, parsed.Section?.Label ?? "merge-queue", StringComparison.Ordinal)) return;
            if (parsed.Errors.Count == 0 && parsed.Section is not { Enabled: true }) return;
        }

        var pull = await context.Forge.GetPullRequestAsync(repository, number, ct)
            ?? throw new ForgeRequestException($"Pull request #{number} of {repository.FullName} could not be read.", null);

        if (entry is null)
        {
            entry = new MergeQueueEntry { Id = Id<MergeQueueEntry>.FromTrusted(id), Repository = repository.Id.Value, Number = number };
            await session.StoreAsync(entry, id, ct);
        }
        BeginRun(entry, pull, actor, source);
        entry.Config = parsed.Section?.Snapshot($"{defaultBranch}", repository, context.Account) ?? new MergeQueueConfigSnapshot();
        // #660 G11: every run has a log, whatever queued it; a /queue command's record points at it (G7).
        entry.CommandInvocation = invocation;
        var logKey = RunLogKey(repository, entry);
        entry.LogId = LogIds.ForKey(logKey).Value;
        // Related to the repository, not the entry: a merge-queue entry is no persistent object, so only the repository's
        // own gate can open the log (G15, ISparkReadAccess).
        await using var runLog = commands.OpenLog(null, logKey, repository.Id.Value);
        logger.LogInformation("Merge queue: @{Actor} queued #{Number} in {Repository} ({Source}), run {Run}", actor, number, repository.FullName, source, entry.Run);
        var runId = entry.Run.ToString(CultureInfo.InvariantCulture);
        var runLogId = entry.LogId;
        afterSave.Add(token => commands.LinkLogAsync(invocation, runLogId, token));

        try
        {
            if (await RefusalAsync(context, entry, pull, parsed, actor, ct) is { } refusal)
            {
                await RefuseAsync(context, entry, refusal.Code, refusal.Message, source, label, ct, permissionsUrl: refusal.PermissionsUrl);
                afterSave.Add(token => commands.FinishAsync(invocation, ECommandOutcome.Refused, refusal.Message, token));
                return;
            }
        }
        catch (ForgeAccessDeniedException ex)
        {
            await RefuseAsync(context, entry, "permission", $"The forge refused a call the queue needs: {ex.Message}", source, label, ct, permissions: true);
            afterSave.Add(token => commands.FinishAsync(invocation, ECommandOutcome.Failed, $"The forge refused a call the queue needs: {ex.Message}", token));
            return;
        }

        afterSave.Add(token => commands.StartedAsync(invocation, $"Queued as run {runId}.", mergeQueueRun: runId, cancellationToken: token));
        Transition(entry, EMergeQueueEntryState.Queued, $"queued by @{actor} ({source.ToString().ToLowerInvariant()})");
        await webhooks.PublishAsync(new MergeQueueEntryQueued(MergeQueuePullRequest.Of(entry, context.Repository), Utc(Now)),
            context.Repository, $"{entry.Id}/{entry.Run}/queued", ct);
        var waiting = context.Document.LaneFor(entry.BaseBranch).Waiting;
        if (await SourceOrderPositionAsync(context, entry, waiting, ct) is { } before)
            waiting.Insert(before, entry.Id.Value);
        else
            waiting.Add(entry.Id.Value);
        // Its turn first: on an idle lane it starts at once, and its first check run is the one in progress. A pull request
        // that waits gets its "Queued" check, with "Remove from queue" (§0 O32), from the line's refresh, or here when it is
        // further back than the refresh reaches.
        await StartNextAsync(context, entry.BaseBranch, ct);
        if (entry.State == EMergeQueueEntryState.Queued && entry.QueueCheckSha is null)
            await PublishCheckAsync(context, entry, ct);
        // Segment F: behind a held backport, it says so.
        if (entry.State == EMergeQueueEntryState.Queued && context.Document.LaneFor(entry.BaseBranch).Current is { } current
            && await session.LoadAsync<MergeQueueEntry>(current, ct) is { State: EMergeQueueEntryState.Held } held)
            await AttentionAsync(async () => { await attention.BlockedAsync(repository, held, entry, ct); return true; }, held);
    }

    /// <summary>Resets the per-pull-request document for a new run, keeping the earlier runs' outcomes.</summary>
    private void BeginRun(MergeQueueEntry entry, ForgePullRequest pull, string actor, EMergeQueueCommandSource source)
    {
        if (entry.Run > 0)
        {
            entry.PastRuns.Add(new MergeQueuePastRun
            {
                Run = entry.Run, State = entry.State, Reason = entry.EvictionReason, PinnedHeadSha = entry.PinnedHeadSha,
                MergeCommitSha = entry.MergeCommitSha, FinishedAtUtc = entry.FinishedAtUtc,
            });
            if (entry.PastRuns.Count > MergeQueueEntry.MaxPastRuns) entry.PastRuns.RemoveAt(0);
        }

        entry.Run++;
        entry.Generation++;
        entry.CommandInvocation = null;
        entry.LogId = null;
        entry.BaseBranch = pull.BaseRef;
        entry.PinnedHeadSha = pull.HeadSha;
        entry.ExpectedHeadSha = pull.HeadSha;
        entry.KnownShas = [pull.HeadSha];
        entry.EnqueuedBy = actor;
        entry.EnqueuedVia = source;
        entry.HeadBranch = pull.HeadRef;
        entry.IsFork = pull.IsFromFork;
        entry.AuthorLogin = pull.AuthorLogin;
        entry.Title = pull.Title;
        entry.CoAuthors = null;
        entry.BackportOf = null;
        entry.EnqueuedAtUtc = Now;
        entry.StateChangedAtUtc = Now;
        entry.StartedAtUtc = null;
        entry.FinishedAtUtc = null;
        entry.BaseSha = null;
        entry.PreparedSha = null;
        // An earlier run's queue branch is its own Cleanup's to delete (D5); this run's push leases on "absent" and resets
        // a branch it finds instead (§0 D65).
        entry.QueueBranchSha = null;
        entry.ResolvedPaths = [];
        entry.BaseChangedWorkflows = false;
        entry.WorkflowPaths = [];
        entry.WorkflowGuardBypassed = false;
        entry.Dispatches = [];
        entry.RegenerateWorkflows = [];
        entry.Resolutions = null;
        entry.ResolverVersion = null;
        entry.FinalSha = null;
        entry.DirectMerge = false;
        entry.RequiredChecks = [];
        entry.ExpectedChecks = [];
        entry.ExpectedCheckApps = [];
        entry.DroppedExpectedChecks = [];
        entry.StuckSinceUtc = null;
        entry.StuckChecks = [];
        entry.StuckCommented = false;
        entry.CheckRetries = 0;
        entry.MergeRequestId = null;
        entry.FollowsPendingRequest = false;
        entry.MergeCommitSha = null;
        entry.HeadModifiedRetries = 0;
        entry.PrepareAttempts = 0;
        entry.TransientFailures = 0;
        entry.LastError = null;
        entry.Polls = 0;
        entry.EvictionReason = null;
        entry.EvictionMessage = null;
        entry.EvictionPaths = [];
        entry.PermissionsUrl = null;
        entry.Warnings = [];
        entry.History = [];
        // A new run starts a new check run: the earlier run's ended completed, and GitHub does not reliably reopen a completed
        // one (GitHubForgeMergeQueue.PublishQueueCheckAsync). Under the same name, the new run takes over from the ended one
        // and from the "Not queued" check, and with them their button (§0 O30, D88).
        entry.QueueCheckSha = null;
        entry.QueueCheckId = null;
    }

    /// <param name="PermissionsUrl">The installation's acceptance page, for a refusal that accepting there would lift (O17).</param>
    private sealed record Refusal(string Code, string Message, string? PermissionsUrl = null);

    /// <summary>Every enqueue condition, in the order a person would want to hear about them. Null: accepted.</summary>
    private async Task<Refusal?> RefusalAsync(Context context, MergeQueueEntry entry, ForgePullRequest pull, MergeQueueYmlResult parsed, string actor, CancellationToken ct)
    {
        var repository = context.Repository;
        if (parsed.Errors.Count > 0)
            return new("configuration", "`coverage.yml` on the default branch has errors in `mergeQueue:`:\n" + string.Join("\n", parsed.Errors.Select(e => $"- {e}")));
        if (parsed.Section is not { Enabled: true } section)
            return new("disabled", "The merge queue is not enabled: `coverage.yml` on the default branch needs `mergeQueue: { enabled: true }`. A pull request that adds it is merged without the queue.");
        if (!pull.IsOpen)
            return new("closed", "The pull request is closed.");
        if (pull.IsDraft)
            return new("draft", "The pull request is a draft.");
        // O16. Here and below, what people read names no PRD id: they never saw the PRD (§0 D72). The ids stay in comments.
        if (!section.Queues(pull.BaseRef))
            return new("branch", $"`{pull.BaseRef}` is not a queue branch: `coverage.yml` on the default branch lists {string.Join(", ", section.Branches.Select(b => $"`{b}`"))}"
                + (section.LinePattern is { } lines && section.Branches.Contains(MergeQueueBranches.SupportedLines) ? $" (`{MergeQueueBranches.SupportedLines}`: `{lines}`)." : "."));
        // #570 M8 (D4): a line that only supported-lines names must be a supported one.
        if (section.QueuesOnlyAsSupportedLine(pull.BaseRef)
            && (await PackageVersioning.SupportedLines.ReadAsync(session, context.Queue, repository, Versioning.Releases.ReleaseLinePattern.Parse(section.LinePattern!),
                section.LineOverrides, ct)).FirstOrDefault(l => l.Branch == pull.BaseRef) is { Supported: false } unsupported)
            return new("branch", $"`{pull.BaseRef}` is not a supported line ({unsupported.Reason}), so `{MergeQueueBranches.SupportedLines}` does not queue it.");

        // O9 / T2: the actor needs the write role; a triage user's label or a fork author's comment is refused.
        var role = await ActorRoleAsync(context, actor, entry.EnqueuedVia, ct);
        if (role < EForgeRepositoryRole.Write)
            return new("role", $"@{actor} needs at least write access to queue a pull request (has {role.ToString().ToLowerInvariant()}).");

        // §0 D95: what this configuration takes must be declared by the App and accepted by the installation before
        // anything is pushed. Otherwise the first sign was a 403 on the regenerate dispatch after the queue branch was pushed.
        if (await AppPermissionsRefusalAsync(context, entry, ct) is { } permissionRefusal)
            return permissionRefusal;
        var bypass = Bypasses(role, entry.Config.BypassRole);

        // O3: the queue pushes the rebased commit to the fork through "Allow edits by maintainers".
        if (pull.IsFromFork && (pull.HeadRepositoryFullName is null || !pull.MaintainerCanModify))
            return new("fork", pull.HeadRepositoryFullName is null
                ? "The pull request's fork no longer exists."
                : $"The queue pushes the rebased commit to {pull.HeadRepositoryFullName}, which needs \"Allow edits by maintainers\" ticked on the pull request. Forks owned by an organization cannot tick it.");

        // O22: the bypass role skips the queue's own approval floor (re-checked before the merge, like the role itself).
        if (bypass)
            entry.Note(Now, $"@{actor} has the {role.ToString().ToLowerInvariant()} role, which bypasses the approval floor");
        else if (await ApprovalFloorRefusalAsync(context, entry, ct) is { } floor)
            return floor;

        // D8, D16, T7, O18: read the base branch's rules once, at enable time for this run.
        var rules = await context.Queue.GetBranchRulesAsync(repository, pull.BaseRef, ct);
        if (rules.HasNativeMergeQueue)
            return new("native-queue", $"`{pull.BaseRef}` requires GitHub's own merge queue. Turn that rule off: the two queues cannot share a branch.");
        // §0 D62: the queue's own check is in progress while the queue merges, so a branch that requires it never merges.
        if (rules.RequiredChecks.Contains(CheckGate.QueueCheckName, StringComparer.Ordinal))
            return new("self-required", $"`{pull.BaseRef}` requires the \"{CheckGate.QueueCheckName}\" check, which is the queue's own: it is still in progress while the queue merges, "
                + "so GitHub would refuse every merge the queue asks for. Remove it from the branch's required checks (ruleset or branch protection).");
        // Segment E: on a release line, a checks-only ruleset may exempt the App (ruleset 3 with `current: promote`, so the
        // App can push promotions). Nothing merges unchecked: the queue waits for the required checks itself (below), and
        // there is no review rule for GitHub to waive.
        var onLine = MergeQueueBranches.IsLine(entry.Config.LinePattern, pull.BaseRef);
        foreach (var ruleset in rules.Rulesets.Where(r => r.RuleTypes.Any(t => t is "pull_request" or "required_status_checks")
            && !(onLine && r.Bypass == EForgeRulesetBypass.Exempt && !r.RuleTypes.Contains("pull_request", StringComparer.Ordinal))))
        {
            if (ruleset.Bypass != EForgeRulesetBypass.Never)
                return new("bypass", ruleset.Bypass == EForgeRulesetBypass.Unknown
                    ? $"Ruleset '{ruleset.Name ?? ruleset.Id.ToString(CultureInfo.InvariantCulture)}' holds the reviews or checks, and whether the App can bypass it could not be read. The queue must be held to it."
                    : $"The App can bypass ruleset '{ruleset.Name ?? ruleset.Id.ToString(CultureInfo.InvariantCulture)}' ({ruleset.Bypass}), which holds the reviews or checks. Remove the App from its bypass list: only the \"Restrict updates\" ruleset may exempt it.");
        }
        if (rules.DismissStaleReviewsOnPush)
            entry.Warnings.Add("The branch dismisses stale approvals on push. The queue's regenerate commit changes the diff, so GitHub would dismiss the approval and the merge would be refused; turn \"dismiss stale approvals\" off for queue branches.");
        if (rules.RequireLastPushApproval)
            entry.Warnings.Add("The branch requires approval of the most recent push by someone else. The queue's commit is the most recent push, so the merge would be refused; turn that rule off for queue branches.");
        entry.RequiredChecks = [.. rules.RequiredChecks.Order(StringComparer.Ordinal)];

        // O12's expected minimum (§0 D45): the checks that reported on the pinned head, each with its App, which decides
        // whether it may be dropped as stale later (#714 Dec9). Only on a branch that requires no check (#809 D1, D2): a
        // check something other than a push started (a label, an edit, a review) never reports on the queue's commit, so
        // a branch that requires checks has those as its minimum, as GitHub's own queue does. The head is read either
        // way, for the repository's known checks (D4).
        var onHead = await context.Queue.GetChecksOnCommitAsync(repository, pull.HeadSha, ct);
        IReadOnlyList<ForgeReportedCheck> expected = entry.RequiredChecks.Count == 0 ? onHead : [];
        entry.ExpectedChecks = [.. expected.Select(check => check.Name)];
        entry.ExpectedCheckApps = expected
            .Where(check => check is { Kind: EForgeCheckKind.CheckRun, AppSlug.Length: > 0 })
            .ToDictionary(check => check.Name, check => check.AppSlug!, StringComparer.Ordinal);
        await RecordReportedChecksAsync(context, onHead.Select(check => new ForgeCheck
        {
            Name = check.Name,
            Kind = check.Kind,
            AppSlug = check.AppSlug,
            AppId = check.AppId,
            OnPullRequest = check.OnPullRequest,
        }), ct);
        // #714 Dec11: a list with one entry per job is offered the switch to one summary job, once.
        await notices.OfferSummaryJobAsync(repository, pull.BaseRef, rules, ct);
        return null;
    }

    /// <summary>
    /// O11, at enqueue and again right before the merge (§0 D61). An approval counts only when it is the reviewer's latest
    /// word, was given on the pinned head (or on a commit the queue wrote from it), comes from someone other than the author
    /// and from a <c>write</c> user (§0 D47). A <c>write</c> user whose latest word is "changes requested" vetoes the merge
    /// under either floor, approvals or not (§0 D61). <see cref="EMergeQueueApprovalFloor.RepositoryRules"/> has no floor of
    /// the queue's own, so neither applies there.
    /// </summary>
    private async Task<Refusal?> ApprovalFloorRefusalAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        var floor = entry.Config.ApprovalFloor;
        if (floor == EMergeQueueApprovalFloor.RepositoryRules) return null;

        var author = entry.AuthorLogin;
        bool IsAuthor(string login) => string.Equals(login, author, StringComparison.OrdinalIgnoreCase);
        var latest = (await context.Queue.GetReviewsAsync(context.Repository, entry.Number, ct))
            .Where(r => r.ReviewerLogin is not null && r.State is not (EForgeReviewState.Commented or EForgeReviewState.Pending or EForgeReviewState.Other))
            .GroupBy(r => r.ReviewerLogin!, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.Last())
            .Where(r => !IsAuthor(r.ReviewerLogin!))
            .ToList();

        foreach (var objection in latest.Where(r => r.State == EForgeReviewState.ChangesRequested))
            if (await context.Queue.GetActorRoleAsync(context.Repository, objection.ReviewerLogin!, ct) >= EForgeRepositoryRole.Write)
                return new("approval", $"@{objection.ReviewerLogin} has write access and requested changes. The queue does not merge while a writer's latest review requests changes.");

        if (floor == EMergeQueueApprovalFloor.ExternalAuthors && author is not null
            && await context.Queue.GetActorRoleAsync(context.Repository, author, ct) >= EForgeRepositoryRole.Write)
            return null;

        // A backport the App opened counts as a writer's under ExternalAuthors (owner, 2026-11-07: "exempt our own bot").
        // The App is never a collaborator, so without this every backport waited for a person. The change passed the floor
        // on its own pull request, and only a writer or an App with write access pushes to a branch in the base repository.
        // Always still holds it until a writer approves, and that approval queues it (QueueApprovedBackportAsync).
        if (floor == EMergeQueueApprovalFloor.ExternalAuthors && await IsAppsOwnBackportAsync(context, entry, ct))
            return null;

        // Segment D (Q13, owner: "backporting features into previous/current versions should be effortless"): under any floor,
        // a backport the App opened needs no approval while ruleset 4 keeps everyone but the App and the admins off its
        // branch, so its content is the App's pick or an admin's resolution. Read live from the branch's rules each time: a
        // ruleset removed or loosened later brings the approval back. A writer's request for changes (above) still vetoes.
        if (await IsAppsOwnBackportAsync(context, entry, ct) && await BackportBranchProtectedAsync(context, entry, ct))
            return null;

        // Dependency-updates PRD R27 (S18-D3): the updater's own rolling pull request counts as approved when its pinned head
        // is the commit the bot pushed and validated itself and no human commit is on the branch. The App is never a
        // collaborator, so the floor could otherwise never pass without a person. A replayed human commit makes the head a
        // person's work again: the normal rule applies. A writer's request for changes (above) still vetoes, and the
        // branch's required reviews still apply, because the forge enforces those itself.
        if (await IsBotsOwnRollingHeadAsync(context, entry, ct))
            return null;

        var approvers = latest
            .Where(r => r.State == EForgeReviewState.Approved && r.CommitSha is { } sha && entry.KnownShas.Contains(sha, StringComparer.OrdinalIgnoreCase))
            .Select(r => r.ReviewerLogin!);
        foreach (var approver in approvers)
            if (await context.Queue.GetActorRoleAsync(context.Repository, approver, ct) >= EForgeRepositoryRole.Write)
                return null;

        return new("approval", floor == EMergeQueueApprovalFloor.Always
            ? $"This repository's approval floor needs an approval of commit `{Short(entry.PinnedHeadSha)}` by someone with write access other than the author."
            : $"@{author ?? "the author"} does not have write access, so an approval of commit `{Short(entry.PinnedHeadSha)}` by someone with write access is needed.");
    }

    /// <summary>
    /// R27: <paramref name="entry"/> is the dependency updater's rolling pull request, on its own branch, pinned at the head
    /// the bot pushed (<see cref="DependencyUpdateRun.RollingSha"/>), which is the bot's own commit
    /// (<see cref="DependencyUpdateRun.RollingBotSha"/>): no human commit replayed on top.
    /// </summary>
    private async Task<bool> IsBotsOwnRollingHeadAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        // #568 D13: a release line's rolling branch is the line's run's.
        if (!DependencyUpdateRun.IsRollingBranch(entry.HeadBranch, out var line) || context.Repository.Id.Value is not { Length: > 0 } repositoryId)
            return false;
        var run = await session.LoadAsync<DependencyUpdateRun>(DependencyUpdateRun.ForRepository(repositoryId, line), ct);
        return run is { PullRequestNumber: { } number, RollingSha: { } rolling, RollingBotSha: { } bot }
            && number == entry.Number
            && string.Equals(rolling, bot, StringComparison.OrdinalIgnoreCase)
            && string.Equals(entry.PinnedHeadSha, rolling, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// <paramref name="entry"/> is a backport pull request the App opened: a <see cref="BackportPullRequest"/> records it,
    /// and its head is not in a fork.
    /// </summary>
    private async Task<bool> IsAppsOwnBackportAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
        => !entry.IsFork && context.Repository.Id is { } repositoryId
           && await session.LoadAsync<BackportPullRequest>(BackportPullRequest.DocumentId(repositoryId.Value, entry.Number), ct) is not null;

    /// <summary>
    /// A ruleset on the pull request's <c>backport/*</c> head restricts its creation, updates and deletion, and the App is
    /// exempt from it: only the App and whoever else that ruleset lets through can have written the branch. Ruleset 4 of
    /// "Set up rulesets" is that ruleset; any ruleset with the same rules counts.
    /// </summary>
    private async Task<bool> BackportBranchProtectedAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.HeadBranch is not { } head || !head.StartsWith("backport/", StringComparison.Ordinal)) return false;
        var rules = await context.Queue.GetBranchRulesAsync(context.Repository, head, ct);
        return rules.Rulesets.Any(r => r.Bypass == EForgeRulesetBypass.Exempt
            && MergeQueueRulesetPlanner.BackportBranchRules.All(type => r.RuleTypes.Contains(type, StringComparer.Ordinal)));
    }

    // ═══ Held backports on release lines (release lines recovery plan, segment C) ════════════════════

    /// <summary>
    /// A backport the App opened onto a release line is held rather than evicted: its line takes backports in the default
    /// branch's order, and evicting one would let the next one merge without it. Every other pull request, a person's
    /// pull request into a line included, is evicted as before.
    /// </summary>
    private async Task<bool> HoldsAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
        => MergeQueueBranches.IsLine(entry.Config.LinePattern, entry.BaseBranch) && await IsAppsOwnBackportAsync(context, entry, ct);

    /// <summary>
    /// Keeps the entry as its lane's current one, so nothing behind it starts, and tells the pull request what it waits for.
    /// The label stays; the regenerate run is abandoned as on an eviction. The queue branch stays until the run ends.
    /// </summary>
    private async Task HoldAsync(Context context, MergeQueueEntry entry, string reason, string message, IReadOnlyList<string>? paths, CancellationToken ct)
    {
        entry.EvictionReason = reason;
        entry.EvictionMessage = message;
        entry.EvictionPaths = [.. paths ?? []];
        await AbandonRunAsync(context, entry, ct);
        Transition(entry, EMergeQueueEntryState.Held, $"held ({reason})");
        entry.HeldSinceUtc = Now;
        entry.HeldReminders = 0;
        await PublishCheckAsync(context, entry, ct);

        // Segment F: who is asked, the label, the held list's row and the blocked checks behind it.
        var waiting = new List<MergeQueueEntry>();
        foreach (var id in context.Document.LaneFor(entry.BaseBranch).Waiting)
            if (await session.LoadAsync<MergeQueueEntry>(id, ct) is { } behind)
                waiting.Add(behind);
        var asked = await AttentionAsync(() => attention.HeldAsync(context.Repository, entry, waiting, ct), entry) ?? string.Empty;

        var checks = reason is "checks-failed" or "checks-timeout" ? ", or re-run its checks until they pass," : string.Empty;
        await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number,
            $"The merge queue holds this backport: {message}\n\n`{entry.BaseBranch}` takes its backports in the order they merged, so the ones "
            + $"behind this one wait for it. Push a fix to `{entry.HeadBranch}`{checks} and the queue takes it up again by itself. "
            + "`/dequeue` lets the line go on without it." + (asked.Length > 0 ? $"\n\n{asked}" : string.Empty), ct), "comment");
        await ScheduleAsync(entry, EMergeQueueStep.HeldReminder, ReminderDelay(), ct);
        logger.LogInformation("Merge queue: holding #{Number} in {Repository} on {Line}: {Reason}", entry.Number, context.Repository.FullName, entry.BaseBranch, reason);
    }

    /// <summary>Q8: a held backport's people are reminded after this many working days, and the code owners after twice that.</summary>
    internal const int ReminderWorkingDays = 2;

    /// <summary>Until <see cref="ReminderWorkingDays"/> working days (Monday to Friday, UTC) from now.</summary>
    private TimeSpan ReminderDelay() => AddWorkingDays(Now, ReminderWorkingDays) - Now;

    internal static DateTime AddWorkingDays(DateTime from, int days)
    {
        var at = from;
        while (days > 0)
        {
            at = at.AddDays(1);
            if (at.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday)) days--;
        }
        return at;
    }

    /// <summary>A reminder for a backport still held (segment F): the first asks again, the second asks the code owners.</summary>
    private async Task RemindAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        entry.HeldReminders++;
        var reminder = entry.HeldReminders;
        if (await AttentionAsync(() => attention.ReminderAsync(context.Repository, entry, reminder, ct), entry) is { } text)
        {
            entry.Note(Now, $"reminder {reminder.ToString(CultureInfo.InvariantCulture)} for the held backport");
            await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number, text, ct), "reminder comment");
        }
        if (reminder < 2)
            await ScheduleAsync(entry, EMergeQueueStep.HeldReminder, ReminderDelay(), ct);
    }

    /// <summary>The hold ends (the backport goes on, or leaves the queue): its label and the blocked checks go.</summary>
    private async Task LeaveHoldAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.HeldSinceUtc is null) return;
        entry.HeldSinceUtc = null;
        entry.HeldReminders = 0;
        await AttentionAsync(async () => { await attention.ReleasedAsync(context.Repository, entry, ct); return true; }, entry);
    }

    /// <summary>Segment F is never a reason for the queue to fail: what it cannot do, it logs.</summary>
    private async Task<T?> AttentionAsync<T>(Func<Task<T>> action, MergeQueueEntry entry)
    {
        try
        {
            return await action();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Merge queue: the held backport's attention failed for {Entry}", entry.Id);
            return default;
        }
    }

    /// <summary>
    /// A push to a held (or running) backport: the run starts again on the new head, from prepare. A backport still waiting
    /// for its turn only takes the new head.
    /// </summary>
    private async Task ResumeAsync(Context context, MergeQueueEntry entry, string sha, CancellationToken ct)
    {
        await LeaveHoldAsync(context, entry, ct);
        entry.PinnedHeadSha = sha;
        entry.ExpectedHeadSha = sha;
        Remember(entry, sha);
        entry.EvictionReason = null;
        entry.EvictionMessage = null;
        entry.EvictionPaths = [];
        if (entry.State == EMergeQueueEntryState.Queued)
        {
            entry.Note(Now, $"the branch moved to {Short(sha)}; the queue takes that head when its turn comes");
            await PublishCheckAsync(context, entry, ct);
            return;
        }
        entry.PrepareAttempts = 0;
        await RestartAsync(context, entry, $"the branch moved to {Short(sha)}; starting again on that head", ct);
    }

    /// <summary>
    /// Checks on a backport held for red or late checks changed. Once every counted check passes (a person re-ran them), the
    /// run goes on to the merge; anything else leaves it held.
    /// </summary>
    private async Task ResumeOnGreenAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.EvictionReason is not ("checks-failed" or "checks-timeout") || entry.FinalSha is null) return;
        var state = await context.Queue.GetCheckStateAsync(context.Repository, entry.FinalSha, ct);
        if (CheckGate.Evaluate(state, entry.Config.CheckExclusions, entry.RequiredChecks, entry.ExpectedChecks).Verdict != ECheckVerdict.Passed) return;

        await LeaveHoldAsync(context, entry, ct);
        entry.EvictionReason = null;
        entry.EvictionMessage = null;
        entry.EvictionPaths = [];
        Transition(entry, EMergeQueueEntryState.AwaitingChecks, $"checks on {Short(entry.FinalSha)} passed; the held backport goes on");
        await GuardedAsync(context, entry, EMergeQueueStep.PollChecks, () => EvaluateChecksAsync(context, entry, fromPoll: false, ct), ct);
    }

    /// <summary>
    /// Where a backport the App opened goes in its line's waiting list: before the first waiting backport whose source
    /// merged later on the default branch, so the line takes them in that order. Null: at the end, as every other pull
    /// request (no recorded source commit, or the forge cannot compare them).
    /// </summary>
    private async Task<int?> SourceOrderPositionAsync(Context context, MergeQueueEntry entry, List<string> waiting, CancellationToken ct)
    {
        if (waiting.Count == 0 || !await HoldsAsync(context, entry, ct)) return null;
        var repositoryId = context.Repository.Id!;
        if (await session.LoadAsync<BackportPullRequest>(BackportPullRequest.DocumentId(repositoryId.Value, entry.Number), ct) is not { SourceSha: { } source })
            return null;

        for (var i = 0; i < waiting.Count; i++)
        {
            if (await session.LoadAsync<MergeQueueEntry>(waiting[i], ct) is not { IsFork: false } other) continue;
            if (await session.LoadAsync<BackportPullRequest>(BackportPullRequest.DocumentId(repositoryId.Value, other.Number), ct) is not { SourceSha: { } otherSource }
                || string.Equals(source, otherSource, StringComparison.OrdinalIgnoreCase))
                continue;
            try
            {
                // The merge base of the two sources is this one's source: it is an ancestor of the other's, so it merged first.
                if (await context.Forge.CompareAsync(context.Repository, source, otherSource, ct) is { MergeBaseSha: { } mergeBase }
                    && string.Equals(mergeBase, source, StringComparison.OrdinalIgnoreCase))
                    return i;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Merge queue: could not order #{Number} in {Repository} by its source; it goes last", entry.Number, context.Repository.FullName);
                return null;
            }
        }
        return null;
    }

    /// <summary>
    /// A review on a pull request that is not in the queue. When it is a backport the App opened, the queue takes that
    /// line's backports, and a writer's latest review approves it with no writer's latest review requesting changes,
    /// the App queues it as it queues a fresh backport (owner, 2026-11-07). The approval floor is checked again at enqueue.
    /// </summary>
    private async Task QueueApprovedBackportAsync(Context context, int number, CancellationToken ct)
    {
        var repository = context.Repository;
        if (repository.Id.Value is not { Length: > 0 } repositoryId || repository.DefaultBranch is not { } defaultBranch) return;
        if (await session.LoadAsync<BackportPullRequest>(BackportPullRequest.DocumentId(repositoryId, number), ct) is not { } backport) return;

        // Like a fresh backport (#570 M7, D12): only where the default branch's backport.enqueue and mergeQueue.branches
        // let the App queue one. Elsewhere a person queues it, and an approval says nothing.
        var yml = await context.Forge.GetFileContentAsync(repository, defaultBranch, CoverageYml.FileName, ct);
        var queue = MergeQueueYml.Parse(yml, defaultBranch) is { Section: { } section, Errors.Count: 0 } ? section : null;
        if (!PackageVersioning.BackportRecipient.Enqueues(PackageVersioning.BackportYml.Parse(yml).Section, queue, backport.Branch)) return;

        var latest = (await context.Queue.GetReviewsAsync(repository, number, ct))
            .Where(r => r.ReviewerLogin is not null && r.State is EForgeReviewState.Approved or EForgeReviewState.ChangesRequested or EForgeReviewState.Dismissed)
            .GroupBy(r => r.ReviewerLogin!, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.Last())
            .ToList();
        var approved = false;
        foreach (var review in latest.Where(r => r.State is EForgeReviewState.Approved or EForgeReviewState.ChangesRequested))
        {
            if (await context.Queue.GetActorRoleAsync(repository, review.ReviewerLogin!, ct) < EForgeRepositoryRole.Write) continue;
            if (review.State == EForgeReviewState.ChangesRequested) return;
            approved = true;
        }
        if (!approved) return;
        // The context may hold an unsaved queue document (a repository whose queue never held anything); enqueueing needs it.
        await session.StoreAsync(context.Document, context.Document.Id.Value, ct);
        await EnqueueAsync(context, number, PackageVersioning.BackportRegenerationEngine.QueueActor, EMergeQueueCommandSource.Backports, null, ct);
    }

    /// <summary>What a run of this configuration takes of the App (§0 D95).</summary>
    private static EMergeQueueAppNeed NeedsOf(MergeQueueConfigSnapshot config)
    {
        var needs = EMergeQueueAppNeed.Core;
        // O36: a rule's own action needs the dispatch as much as postRebaseActionName does.
        if (config.PostRebaseWhen != EPostRebaseWhen.Never && (!string.IsNullOrEmpty(config.PostRebaseActionName) || config.AutoResolve.Any(r => r.Action is not null)))
            needs |= EMergeQueueAppNeed.Dispatch;
        if (config.RetryFlaky > 0)
            needs |= EMergeQueueAppNeed.RerunActions;
        return needs;
    }

    /// <summary>
    /// §0 D95, at enqueue. A permission or event the App itself does not declare refuses <c>app-permissions</c>: no
    /// installation can accept it, only the App's owner can add it. A needed permission the App declares but the
    /// installation has not accepted yet refuses <c>permission</c>, with the acceptance link. <c>workflows</c> only warns:
    /// only a push that touches a workflow file takes it (§0 D59). Fails open: when nothing can be read, the run goes ahead
    /// and a 403 later still evicts.
    /// </summary>
    private async Task<Refusal?> AppPermissionsRefusalAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (PermissionSource(context) is not { } source) return null;
        var needs = NeedsOf(entry.Config);

        if (await AppGapsAsync(source, needs, ct) is { IsEmpty: false } gaps)
            return new("app-permissions", AppGapsMessage(gaps, needs));

        if (await AppGapsAsync(source, EMergeQueueAppNeed.Workflows, ct) is { IsEmpty: false } workflowGaps)
            entry.Warnings.Add($"The App does not request {Permissions(workflowGaps.MissingPermissions)}, so a run whose rebase changes a workflow file cannot push it. "
                + $"The App's owner adds it under Permissions & events on {SettingsLink(workflowGaps.SettingsUrl)}, then each installation accepts it.");

        // §0 D106: closing the linked issues runs after the merge and never holds it up, so its gap only warns.
        if (await AppGapsAsync(source, EMergeQueueAppNeed.CloseIssues, ct) is { IsEmpty: false } issueGaps)
            entry.Warnings.Add($"The App does not request {Permissions(issueGaps.MissingPermissions)}, so after the merge the queue cannot close the issues this pull request links if GitHub leaves them open. "
                + $"The App's owner adds it under Permissions & events on {SettingsLink(issueGaps.SettingsUrl)}, then each installation accepts it.");

        if (context.Account is { } account
            && await PendingAsync(context, source, ct) is { Pending.Count: > 0 } pending
            && SafeNeededPending(source, pending, needs) is { Count: > 0 } needed)
            return new("permission",
                $"The App's installation on {account.Login} has not accepted {Permissions(needed)} yet, which this repository's merge queue needs. "
                + "Someone who manages the installation accepts the new permissions on its settings page.", pending.HtmlUrl);

        return null;
    }

    private IReadOnlyList<PendingPermission> SafeNeededPending(IForgeInstallationPermissions source, PendingInstallationPermissions pending, EMergeQueueAppNeed needs)
    {
        try
        {
            return source.NeededPending(pending.Pending, needs);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Merge queue: could not tell which pending permissions the queue needs");
            return [];
        }
    }

    /// <summary>The words of an <c>app-permissions</c> refusal or eviction: what is missing, and who can add it where.</summary>
    private static string AppGapsMessage(ForgeAppGaps gaps, EMergeQueueAppNeed needs)
    {
        var parts = new List<string>();
        if (gaps.MissingPermissions.Count > 0)
            parts.Add($"does not request {Permissions(gaps.MissingPermissions)}");
        if (gaps.MissingEvents.Count > 0)
            parts.Add($"is not subscribed to {string.Join(", ", gaps.MissingEvents.Select(e => $"\"{Words(e)}\""))}");
        var why = needs.HasFlag(EMergeQueueAppNeed.Dispatch) || needs.HasFlag(EMergeQueueAppNeed.RerunActions)
            ? "which this repository's merge queue needs (its `coverage.yml` dispatches a workflow or re-runs failed jobs)"
            : "which the merge queue needs";
        return $"The App itself {string.Join(" and ", parts)}, {why}. Accepting permissions on the installation cannot add them: "
            + $"the App's owner adds them under Permissions & events on {SettingsLink(gaps.SettingsUrl)}, then each installation accepts them.";
    }

    private static string Permissions(IEnumerable<PendingPermission> permissions)
        => string.Join(", ", permissions.Select(p => $"{p.DisplayName} ({p.Declared})"));

    private static string SettingsLink(string? url) => url is { Length: > 0 } ? $"[the App's settings page]({url})" : "the App's settings page";

    /// <summary><c>workflow_run</c> → <c>Workflow run</c>.</summary>
    private static string Words(string name)
    {
        var words = name.Replace('_', ' ').Trim();
        return words.Length == 0 ? name : char.ToUpperInvariant(words[0]) + words[1..];
    }

    private async Task RefuseAsync(Context context, MergeQueueEntry entry, string code, string message, EMergeQueueCommandSource source, string? label, CancellationToken ct, bool permissions = false, string? permissionsUrl = null)
    {
        Transition(entry, EMergeQueueEntryState.Refused, $"refused: {code}");
        entry.EvictionReason = code;
        entry.EvictionMessage = message;
        entry.FinishedAtUtc = Now;
        context.Document.Record(Outcome(entry));
        entry.PermissionsUrl = permissionsUrl ?? (permissions ? await PermissionsUrlAsync(context, ct) : null);
        await PublishCheckAsync(context, entry, ct, offer: OffersAfterRefusal(code));

        // The label's own removal answers a label; a comment answers everything else, the check's button included.
        if (source == EMergeQueueCommandSource.Label)
            await BestEffortAsync(() => context.Queue.RemoveLabelAsync(context.Repository, entry.Number, label ?? entry.Config.Label, ct), "remove the label");
        else
            await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number,
                $"The merge queue did not queue this pull request: {message}"
                + (entry.PermissionsUrl is { } url ? $"\n\n[Accept the App's new permissions]({url})." : string.Empty), ct), "comment");
        logger.LogInformation("Merge queue: refused #{Number} in {Repository}: {Code}", entry.Number, context.Repository.FullName, code);
    }

    /// <summary>
    /// Whether a refusal leaves the "Add to merge queue" button on the check (§0 O30): not when no click could be accepted
    /// until the pull request or the configuration changes, because then the offer would only refuse again. Any other
    /// refusal may pass for the next person to click (a writer, after an approval, once a rule or permission is fixed).
    /// </summary>
    private static bool OffersAfterRefusal(string code)
        => code is not ("configuration" or "disabled" or "closed" or "draft" or "branch");

    /// <param name="invocation">The <c>/dequeue</c> comment's command (#660): 🎉 when it removed the run (G2).</param>
    private async Task DequeueAsync(Context context, int number, string actor, EMergeQueueCommandSource source, string? label, CancellationToken ct,
        string? invocation = null)
    {
        if (await LoadActiveAsync(context.Repository.Id.Value, number, ct) is not { } entry)
        {
            afterSave.Add(token => commands.FinishAsync(invocation, ECommandOutcome.NoChange, $"#{number} is not in the queue.", token));
            return;
        }
        if (source == EMergeQueueCommandSource.Label && !string.Equals(label, entry.Config.Label, StringComparison.Ordinal)) return;
        await using var runLog = OpenRunLog(entry);

        // The author may always withdraw; anyone else needs the role that could have queued it (T2).
        var mayDequeue = string.Equals(actor, entry.AuthorLogin, StringComparison.OrdinalIgnoreCase)
            || await context.Queue.GetActorRoleAsync(context.Repository, actor, ct) >= EForgeRepositoryRole.Write;
        if (!mayDequeue)
        {
            entry.Note(Now, $"@{actor} asked to dequeue without write access; ignored");
            logger.LogInformation("Merge queue: @{Actor} asked to dequeue #{Number} without write access; ignored", actor, number);
            afterSave.Add(token => commands.FinishAsync(invocation, ECommandOutcome.Refused,
                $"Only the author or someone with write access may remove #{number} from the queue; @{actor} is neither.", token));
            return;
        }

        await EndAsync(context, entry, EMergeQueueEntryState.Dequeued, $"Removed from the queue by @{actor}.", ct, offer: true);
        afterSave.Add(token => commands.FinishAsync(invocation, ECommandOutcome.Done, $"Removed #{number} from the queue.", token));
    }

    // ═══ The offer: "Add to merge queue" on the check of a pull request the queue does not hold (§0 O30) ══

    /// <summary>
    /// Puts the queue's own check on a pull request the queue does not hold: completed, neutral, "Not queued", with the
    /// "Add to merge queue" button, whose click comes back as the clicker's enqueue command (§0 O30, D88). Only on a forge
    /// whose checks carry buttons, in a repository whose default branch turns a working queue on (O16), for an open pull
    /// request that is not a draft and targets a queue branch. Whether the queue can take it (role, fork, approvals, rules)
    /// is the click's to find out, through the same checks as every other way to queue.
    /// </summary>
    /// <param name="besides">A head that already carries the queue's check with the button (the run that just ended): no
    /// second check there.</param>
    /// <remarks>
    /// The head is the one the forge reports now, not the event's: a later push may have overtaken it. A new check run each
    /// time: an offer is completed, and GitHub shows the latest run of a name. Never throws, whatever the forge answers: it
    /// also runs right after an eviction, which must be saved whether or not the offer got through. A failure is logged,
    /// and the label, <c>/queue</c> and the panel still work.
    /// </remarks>
    private async Task OfferAsync(Context context, int number, string? besides, CancellationToken ct)
    {
        var repository = context.Repository;
        if (!HasCheckButtons(context) || repository.DefaultBranch is not { } defaultBranch) return;
        // A queued pull request's check is its run's own.
        if (await LoadActiveAsync(repository.Id.Value, number, ct) is not null) return;

        try
        {
            // O16: the configuration of the DEFAULT branch, as for an enqueue.
            var parsed = MergeQueueYml.Parse(await context.Forge.GetFileContentAsync(repository, defaultBranch, CoverageYml.FileName, ct), defaultBranch);
            if (!parsed.IsUsable || parsed.Section is not { } section) return;
            if (await context.Forge.GetPullRequestAsync(repository, number, ct) is not { IsOpen: true, IsDraft: false } pull
                || !section.Queues(pull.BaseRef)
                || string.Equals(pull.HeadSha, besides, StringComparison.OrdinalIgnoreCase))
                return;

            var checkRunId = await context.Queue.PublishQueueCheckAsync(repository, pull.HeadSha,
                MergeQueueCheckRenderer.RenderOffer(number, section.Label, DetailsUrl(repository), SetupUrl()), null, ct);
            await RecordLatestCheckAsync(context, number, pull.HeadSha, checkRunId, ct);
            logger.LogInformation("Merge queue: offered #{Number} in {Repository} the button on {Sha}", number, repository.FullName, Short(pull.HeadSha));
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Merge queue: could not offer #{Number} in {Repository} the button", number, repository.FullName);
        }
    }

    // ═══ Step 1: start (O20 case 1) or prepare ═══════════════════════════════════════════════════════

    private async Task StartAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        var repository = context.Repository;
        var pull = await ReadPullRequestAsync(context, entry, ct);
        if (pull is null) return;

        var baseSha = await context.Queue.GetBranchHeadAsync(repository, entry.BaseBranch, ct);
        if (baseSha is null)
        {
            await EvictAsync(context, entry, "base-missing", $"The base branch `{entry.BaseBranch}` no longer exists.", ct: ct);
            return;
        }

        // §0 D60: once per run, while the branch still holds the pull request's own commits (after PUBLISH it holds the
        // queue's squash, whose trailers carry them over to a later run).
        entry.CoAuthors ??= [.. CoAuthorTrailers(await context.Queue.GetPullRequestCommitsAsync(repository, entry.Number, ct), entry.AuthorLogin, options.Value.CommitterEmail)];
        entry.BackportOf ??= BackportOf(pull, repository);

        // O20 case 1: the head already contains the latest base, so the commit to merge is the head itself. Its checks
        // decide; nothing is rebased, published or regenerated.
        var comparison = await context.Forge.CompareAsync(repository, baseSha, entry.ExpectedHeadSha, ct);
        if (comparison?.MergeBaseSha is { } mergeBase && string.Equals(mergeBase, baseSha, StringComparison.OrdinalIgnoreCase))
        {
            entry.BaseSha = baseSha;
            entry.FinalSha = entry.ExpectedHeadSha;
            entry.DirectMerge = true;
            // #714 D3 (S2 on the sandbox, 2026-11-28): no prepare runs here, so the .github/** paths the head changes come
            // from this comparison, renames on both sides as the prepare's --no-renames diff gives them. The stuck wait's
            // workflow hint reads them; a truncated comparison can only leave the hint out.
            entry.WorkflowPaths = [.. comparison.Files
                .SelectMany(file => new[] { file.Path, file.PreviousPath })
                .OfType<string>()
                .Where(path => path.StartsWith(".github/", StringComparison.OrdinalIgnoreCase))
                .Distinct(StringComparer.Ordinal)];
            await EnterAwaitingChecksAsync(context, entry, "the head already contains the latest base", ct);
            return;
        }

        if (!writer.IsConfigured)
        {
            await EvictAsync(context, entry, "writer-unavailable", "The pull request needs a rebase, and this server's git writer is not configured (MergeQueue:GitWriterUrl).", ct: ct);
            return;
        }
        // §0 D57: the rebased commit is published to the pull request's branch, and the git writer refuses a name outside
        // its rules. GitHub allows more (a '+', for one), so this is checked here rather than refused by the writer later.
        if (!MergeQueueWireRules.IsBranch(entry.HeadBranch))
        {
            await EvictAsync(context, entry, "branch-name",
                $"The pull request needs a rebase, and the queue's git writer does not push to a branch named like this one ({MergeQueueWireRules.BranchRule}). "
                + "Rename the branch, or rebase it by hand and queue it again.", ct: ct);
            return;
        }
        // T9 (§0 D59): one job, one token. The prepare pushes nothing (§0 D65), so it never needs the workflow permission.
        if (await WriterJobAsync(context, entry, pullRequest: null, pushesWorkflowChanges: false,
                (access, credential) => writer.PrepareAsync(PrepareRequest(context, entry, access, credential, baseSha), ct), ct) is not { } result) return;

        switch (result.Outcome)
        {
            case GitWriterOutcomes.Prepared when result.PreparedSha is { } prepared:
                entry.BaseSha = result.BaseSha ?? baseSha;
                entry.PreparedSha = prepared;
                entry.ResolvedPaths = [.. result.ResolvedPaths];
                // §10.6: how each path was resolved; an older writer says nothing, and every resolved path regenerates.
                entry.Resolutions = result.Resolutions is { } resolutions
                    ? [.. resolutions.Select(r => new MergeQueueResolution { Path = r.Path, Strategy = r.Strategy, Regenerate = r.Regenerate, Rule = r.Rule })]
                    : null;
                entry.ResolverVersion = result.ResolverVersion;
                // O36: the workflows the resolutions need, dispatched one after the other on the same queue commit.
                entry.RegenerateWorkflows = [.. MergeQueueWorkflowGuard.RegenerateWorkflows(entry.Config, entry.Resolutions, entry.ResolvedPaths)];
                entry.Dispatches = [];
                entry.BaseChangedWorkflows = result.BaseChangedWorkflows;
                entry.WorkflowPaths = result.TouchesWorkflows ? [.. result.Paths] : [];
                Remember(entry, prepared);
                // O22: the bypass role matters here only for a same-repository change under .github/** (a fork's never
                // bypasses, O25); the enqueuer's role is read now, when it decides.
                var bypass = result.TouchesWorkflows && !entry.IsFork
                    && Bypasses(await ActorRoleAsync(context, entry.EnqueuedBy, entry.EnqueuedVia, ct), entry.Config.BypassRole);
                // §0 D63, D67: whether to dispatch is decided in one place, together with what a .github/** change may do.
                var plan = MergeQueueWorkflowGuard.AfterPrepare(entry.RegenerateWorkflows, result.TouchesWorkflows, entry.IsFork, bypass);
                entry.WorkflowGuardBypassed = plan == EMergeQueuePlan.Dispatch && result.TouchesWorkflows;
                switch (plan)
                {
                    case EMergeQueuePlan.Dispatch when MergeQueueWorkflowGuard.PublishRegeneratedPaths(entry.Config, entry.Resolutions) is null:
                        // O37: decided before a run spends the repository's CI minutes on a patch the writer could not take.
                        await EvictAsync(context, entry, RegeneratedPathsCap, RegeneratedPathsCapMessage(entry), entry.ResolvedPaths, ct: ct);
                        return;
                    case EMergeQueuePlan.Dispatch:
                        Transition(entry, EMergeQueueEntryState.Preparing, $"prepared {Short(prepared)} on {Short(entry.BaseSha)}; regenerating {entry.ResolvedPaths.Count} resolved path(s) with "
                            + string.Join(", ", entry.RegenerateWorkflows)
                            + (entry.WorkflowGuardBypassed ? $"; its .github/** change runs with them because @{entry.EnqueuedBy} has the bypass role" : string.Empty));
                        await ScheduleAsync(entry, EMergeQueueStep.Dispatch, null, ct);
                        break;
                    case EMergeQueuePlan.Publish:
                        // §0 D65: nothing is dispatched, so the queue branch is never created. A .github/** change goes
                        // through (O21 A; a fork's too, O25).
                        Transition(entry, EMergeQueueEntryState.Publishing, $"prepared {Short(prepared)} on {Short(entry.BaseSha)}; nothing to regenerate"
                            + (result.TouchesWorkflows ? "; its .github/** change goes through, as no workflow will be dispatched" : string.Empty));
                        await ScheduleAsync(entry, EMergeQueueStep.Publish, null, ct);
                        break;
                    case EMergeQueuePlan.EvictForkTouchesWorkflows:
                        await EvictAsync(context, entry, ForkTouchesWorkflows, ForkTouchesWorkflowsMessage(entry, "Nothing was pushed"), result.Paths, ct: ct);
                        return;
                    default:
                        // D12, O21 A; the admin's merge is O21 B.
                        await EvictAsync(context, entry, "touches-workflows",
                            "The pull request changes files under `.github/` and needs the regenerate workflow, whose run would execute the queue branch's "
                            + "workflow files with this repository's context. Regenerate and rebase by hand, or have an admin merge it by hand.",
                            result.Paths, ct: ct);
                        return;
                }
                await PublishCheckAsync(context, entry, ct);
                break;

            case GitWriterOutcomes.Evicted:
                await EvictWriterAsync(context, entry, result.Reason, result.Detail, result.Paths, ct);
                break;

            case GitWriterOutcomes.HeadMismatch:
                await EvictAsync(context, entry, "author-push", $"The pull request's head is no longer the queued commit `{Short(entry.ExpectedHeadSha)}`. Queue it again to merge the new one.", ct: ct);
                break;

            case GitWriterOutcomes.BaseMoved:
                await RestartAsync(context, entry, $"{entry.BaseBranch} moved while preparing; rebasing again.", ct);
                break;

            default:
                throw new GitWriterUnavailableException($"The git writer answered prepare with {result.Outcome}: {result.Detail}");
        }
    }

    /// <summary>
    /// The writer's <c>evicted</c>: a conflict it may not resolve (O1, O2), from a prepare or from a rebuild. The writer's
    /// detail says why (for a file outside the allow-list, <see cref="MergeQueueResolver.OutsideAllowListDetail"/>), so this
    /// text only says what to do: it used to repeat the reason, and the comment then said it twice (§0 D72). The comment's
    /// own closing line says how to queue it again.
    /// </summary>
    private Task EvictWriterAsync(Context context, MergeQueueEntry entry, string? reason, string? detail, IReadOnlyList<string> paths, CancellationToken ct)
        => EvictAsync(context, entry, reason ?? "conflict",
            reason switch
            {
                "resolver-refused" => $"Rebasing onto `{entry.BaseBranch}` conflicts in a way its auto-resolve strategy does not resolve: only lines both sides inserted at the same place are kept both. Rebase it onto `{entry.BaseBranch}` by hand.",
                "invalid-side" => $"Rebasing onto `{entry.BaseBranch}` conflicts in a file that is already not valid for its type on one side, so the queue does not resolve it. Fix the file, or rebase it onto `{entry.BaseBranch}` by hand.",
                "invalid-result" => $"Rebasing onto `{entry.BaseBranch}` conflicts, and keeping both sides would leave a file that is not valid for its type (for example a name both sides added). Rebase it onto `{entry.BaseBranch}` by hand.",
                "merged-content-invalid" => $"Rebasing onto `{entry.BaseBranch}` merged a file without a conflict, but the merged file is not valid for its type (for example a name both sides added). Rebase it onto `{entry.BaseBranch}` by hand.",
                _ => $"Rebasing onto `{entry.BaseBranch}` conflicts in files the queue may not resolve ({reason}). Rebase it onto `{entry.BaseBranch}` by hand.",
            }
            + (detail is { Length: > 0 } text ? $"\n\n{text}" : string.Empty),
            paths, ct: ct, holdable: true);

    /// <summary>O25: a fork's change under <c>.github/**</c> that needs the regenerate workflow. Never bypassed.</summary>
    internal const string ForkTouchesWorkflows = "fork-touches-workflows";

    /// <summary>O37: the regeneratedPaths and the files a default or preset rule resolved exceed the writer's 64 entries.</summary>
    internal const string RegeneratedPathsCap = "regenerated-paths-cap";

    private static string RegeneratedPathsCapMessage(MergeQueueEntry entry)
        => $"The regenerate patch may touch the {entry.Config.RegeneratedPaths.Count} `regeneratedPaths` globs and each file a default or preset rule resolved "
           + $"({entry.ResolvedPaths.Count} resolved path(s)); together that is more than the {MergeQueueWireRules.MaxGlobs} entries the queue's git writer takes. "
           + "Add a glob covering those files to `mergeQueue.regeneratedPaths`, or rebase and regenerate by hand.";

    /// <summary>Why a fork's <c>.github/**</c> change ends the entry before the dispatch (O25), and what to do instead: a
    /// head that already contains the latest base is merged as it is (O20 case 1), or an admin merges it (O21 B).</summary>
    private static string ForkTouchesWorkflowsMessage(MergeQueueEntry entry, string what)
        => "The pull request comes from a fork, changes files under `.github/` (its own change, or one a rename on the base carries there), and needs "
           + $"the regenerate workflow. That workflow runs on `{entry.QueueBranch}`, a branch of this repository, and pushing the fork's workflow files there "
           + $"would run them with this repository's secrets. {what}, and no role bypasses this. Rebase it onto `{entry.BaseBranch}` and regenerate the "
           + "files by hand (a head that already contains the latest base is merged as it is), or have an admin merge it.";

    /// <summary>
    /// The fields of the prepare, which the queue-branch push and the publish repeat so the writer rebuilds the same commit
    /// (§0 D65). Every date is the run's <see cref="MergeQueueEntry.EnqueuedAtUtc"/>, to the second: a date git stamped
    /// itself would make each job build another commit. <paramref name="baseSha"/>: for the prepare, the base branch's
    /// head as the saga read it; for the others, the base the prepared commit was built on.
    /// </summary>
    private GitWriterPrepareRequest PrepareRequest(Context context, MergeQueueEntry entry, ForgeWriterAccess access, SidecarCredential credential, string? baseSha)
    {
        var date = CommitDate(entry);
        var login = entry.AuthorLogin ?? "unknown";
        return new GitWriterPrepareRequest(
            Provider: context.Repository.Provider.ToCanonicalString(),
            RepoId: context.Repository.GitHubId.ToString(CultureInfo.InvariantCulture),
            CloneUrl: access.CloneUrl,
            Credential: credential,
            BaseBranch: entry.BaseBranch,
            BaseSha: baseSha,
            HeadRef: PullHeadRef(entry),
            HeadSha: entry.ExpectedHeadSha,
            AutoResolve: [.. entry.Config.AutoResolve.Select(GitWriterAutoResolve.From)],
            Author: new GitWriterIdentity(login, options.Value.AuthorEmailFormat.Replace("{login}", login, StringComparison.Ordinal), date),
            Committer: new GitWriterIdentity(options.Value.CommitterName, options.Value.CommitterEmail, date),
            Message: CommitMessage(entry));
    }

    /// <summary>The run's commit date (§0 D65): when it was queued, to the whole second, in UTC.</summary>
    internal static DateTimeOffset CommitDate(MergeQueueEntry entry)
    {
        var utc = DateTime.SpecifyKind(entry.EnqueuedAtUtc, DateTimeKind.Utc);
        return new DateTimeOffset(utc.Ticks - utc.Ticks % TimeSpan.TicksPerSecond, TimeSpan.Zero);
    }

    private async Task ResetQueueBranchAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        var pull = await ReadPullRequestAsync(context, entry, ct);
        if (pull is null) return;
        // T9: the queue branch lives in the base repository; deleting it needs nothing but contents.
        if (await WriterJobAsync(context, entry, pullRequest: null, pushesWorkflowChanges: false,
                (access, credential) => writer.DeleteQueueBranchAsync(new GitWriterDeleteQueueBranchRequest(
                    context.Repository.Provider.ToCanonicalString(), context.Repository.GitHubId.ToString(CultureInfo.InvariantCulture),
                    access.CloneUrl, credential, entry.QueueBranch, ExpectedSha: null), ct), ct) is not { } result) return;
        switch (result.Outcome)
        {
            case GitWriterOutcomes.Deleted:
                entry.PreparedSha = null;
                entry.QueueBranchSha = null;
                await RestartAsync(context, entry, $"reset {entry.QueueBranch}", ct);
                break;
            case GitWriterOutcomes.PushRejected:
                await EvictAsync(context, entry, "push-rejected", $"The forge refused to delete `{entry.QueueBranch}`: {result.Detail}", ct: ct);
                break;
            default:
                throw new GitWriterUnavailableException($"The git writer answered delete with {result.Outcome}: {result.Detail}");
        }
    }

    /// <summary>Back to prepare on the latest base (O20: a moved base is never the pull request's fault), bounded.</summary>
    private async Task RestartAsync(Context context, MergeQueueEntry entry, string why, CancellationToken ct)
    {
        entry.PrepareAttempts++;
        if (entry.PrepareAttempts > MaxPrepareAttempts)
        {
            await EvictAsync(context, entry, "base-churn", $"The base moved {MaxPrepareAttempts} times during this run; queue it again when `{entry.BaseBranch}` is quieter.", ct: ct);
            return;
        }
        await AbandonRunAsync(context, entry, ct);
        entry.FinalSha = null;
        entry.DirectMerge = false;
        entry.Dispatches = [];
        entry.RegenerateWorkflows = [];
        entry.MergeRequestId = null;
        entry.FollowsPendingRequest = false;
        entry.CheckRetries = 0;
        entry.HeadModifiedRetries = 0;
        Transition(entry, EMergeQueueEntryState.Preparing, why);
        await ScheduleAsync(entry, EMergeQueueStep.Start, null, ct);
        await PublishCheckAsync(context, entry, ct);
    }

    // ═══ Step 2: regenerate (D12, D14) ═══════════════════════════════════════════════════════════════

    /// <summary>
    /// Dispatches the next regenerate workflow of <see cref="MergeQueueEntry.RegenerateWorkflows"/> (O36: one after the
    /// other, each on the same queue commit with the same <c>expected_sha</c>, so a later run never sees an earlier run's
    /// patch). Before the first: the fork precondition over every workflow that will run, the queue-branch push, and D12's
    /// identity check of every workflow file. A document from before O36 plans <c>postRebaseActionName</c> alone.
    /// </summary>
    private async Task DispatchAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        var repository = context.Repository;
        if (entry.RegenerateWorkflows.Count == 0 && entry.Config.PostRebaseActionName is { } legacy)
            entry.RegenerateWorkflows = [legacy];
        if (entry.Dispatches.Count >= entry.RegenerateWorkflows.Count)
        {
            Transition(entry, EMergeQueueEntryState.Publishing, "every regenerate workflow ran");
            await ScheduleAsync(entry, EMergeQueueStep.Publish, null, ct);
            return;
        }
        // #570 D9/D12 (owner, 2026-11-05): a release line runs its own copy of the workflow, as its backports do; every
        // other queue branch runs the default branch's.
        var workflowRef = MergeQueueBranches.IsLine(entry.Config.LinePattern, entry.BaseBranch)
            ? entry.BaseBranch
            : repository.DefaultBranch ?? entry.BaseBranch;

        if (entry.Dispatches.Count == 0 && !await BeforeFirstDispatchAsync(context, entry, workflowRef, ct))
            return;

        var file = entry.RegenerateWorkflows[entry.Dispatches.Count];
        // D53 (strays), D14 (correlation); per run (O36) each workflow gets postRebaseTimeout, and a new Generation retires
        // the previous run's timer.
        var inputs = new Dictionary<string, string>
        {
            ["expected_sha"] = entry.PreparedSha!,
            ["pr_number"] = entry.Number.ToString(CultureInfo.InvariantCulture),
            ["queue_run_id"] = $"{entry.Number}.{entry.Run}.{entry.PrepareAttempts}",
        };
        // The fork guard exempted the jobs that skip a fork's run; this input is what skips them. Sent only to a workflow
        // that declares it: GitHub refuses an undeclared input.
        if (entry.IsFork && entry.ForkInputWorkflows.Contains(file, StringComparer.Ordinal))
            inputs[MergeQueueForkGuard.ForkInput] = "true";
        // #657 D17/D18: the formatting workflow proves the whitespace resolutions from the two sides the prepare merged, the
        // base it rebased onto and the head it took; it computes the merge base itself.
        if (file == FormattingWorkflow.FileName)
        {
            inputs["mode"] = "pipeline";
            inputs["ours_sha"] = entry.BaseSha!;
            inputs["theirs_sha"] = entry.ExpectedHeadSha;
        }
        var request = new WorkflowHookRequest(file, entry.QueueBranch, inputs, TimeSpan.FromMinutes(entry.Config.PostRebaseTimeoutMinutes), RegeneratePurpose);
        var dispatch = await hook.DispatchAsync(Saga(context, entry), request, dispatched =>
        {
            entry.Dispatches.Add(new MergeQueueDispatch { Workflow = file, RunId = dispatched.RunId, RunUrl = dispatched.RunUrl });
            Transition(entry, EMergeQueueEntryState.Regenerating, entry.RegenerateWorkflows.Count == 1
                ? $"dispatched {file} run {dispatched.RunId}"
                : $"dispatched {file} run {dispatched.RunId} ({entry.Dispatches.Count} of {entry.RegenerateWorkflows.Count})");
            return Task.CompletedTask;
        }, ct);

        switch (dispatch.Outcome)
        {
            case EWorkflowHookDispatch.Refused:
                await EvictAsync(context, entry, "dispatch-refused", $"The forge refused to run `{file}` on `{entry.QueueBranch}` ({dispatch.ForgeOutcome}): {dispatch.Message}", ct: ct);
                return;
            case EWorkflowHookDispatch.Uncorrelated:
                await EvictAsync(context, entry, "dispatch-uncorrelated", $"The forge started `{file}` without saying which run it is, so its result cannot be trusted.", ct: ct);
                return;
        }
        await PublishCheckAsync(context, entry, ct);
    }

    /// <summary>
    /// What must hold before the queue branch is written and the first workflow dispatched: the fork precondition for
    /// every workflow that will run (§0 D65 (d)), the push itself (§0 D65 (b)), and D12 for every workflow file. True: go
    /// on; false: the entry was evicted, restarted or sent to reset the branch.
    /// </summary>
    private async Task<bool> BeforeFirstDispatchAsync(Context context, MergeQueueEntry entry, string workflowRef, CancellationToken ct)
    {
        // What people read: "the default branch", or the line by name.
        var source = workflowRef == context.Repository.DefaultBranch ? "the default branch" : $"`{workflowRef}`";
        // §0 D65 (d): the dispatch needs the prepared commit on the queue branch, a branch of this repository. For a fork's
        // pull request that is the fork's code, and it goes there only when nothing there can run it with the repository's
        // secrets. A same-repository pull request was pushed by someone with write access, whose own push ran all that.
        if (entry.IsFork)
        {
            var verdict = await hook.CheckForkAsync(Saga(context, entry),
                new WorkflowHookForkCheck(entry.BaseSha!, entry.BaseBranch, workflowRef, entry.RegenerateWorkflows, entry.QueueBranch), ct);
            if (verdict.MissingWorkflow is { } missing)
            {
                await EvictAsync(context, entry, "workflow-missing", $"`{missing}` does not exist on {source}, so the regenerate step cannot run.", ct: ct);
                return false;
            }
            if (verdict.Findings is { Count: > 0 } findings)
            {
                await EvictAsync(context, entry, MergeQueueForkGuard.ReasonCode, ForkRefusal(entry, findings), [.. findings.Select(f => f.Path).Distinct(StringComparer.Ordinal)], ct: ct);
                return false;
            }
            entry.ForkInputWorkflows = [.. verdict.ForkInputWorkflows ?? []];
            entry.Note(Now, $"the fork precondition holds: no workflow runs on a push of {entry.QueueBranch}, and {string.Join(", ", entry.RegenerateWorkflows)} "
                + (entry.RegenerateWorkflows.Count == 1 ? "is" : "are") + " read-only");
        }

        // §0 D65 (b): the queue branch is written now, and only for a dispatch.
        if (!await PushQueueBranchAsync(context, entry, ct)) return false;

        // D12: the run executes the workflow file of the dispatched ref. A change under .github/** reaches a dispatch only
        // through O22's bypass role (a same-repository pull request, §0 D63); either way, every regenerate workflow itself
        // must be byte-for-byte the default branch's (a release line's own, #570 D9), and that is never bypassed.
        switch (await hook.VerifyProvenanceAsync(Saga(context, entry), workflowRef, entry.PreparedSha!, entry.RegenerateWorkflows, ct))
        {
            case { Kind: EWorkflowHookProvenance.Missing, Path: var path }:
                await EvictAsync(context, entry, "workflow-missing", $"`{path}` does not exist on {source}, so the regenerate step cannot run.", ct: ct);
                return false;
            case { Kind: EWorkflowHookProvenance.Differs, Path: var path }:
                await EvictAsync(context, entry, "workflow-differs", workflowRef == context.Repository.DefaultBranch
                    ? $"`{path}` on the queue commit is not the default branch's. The queue only runs the default branch's workflow; bring `{entry.BaseBranch}` in line with it."
                    : $"`{path}` on the queue commit is not `{workflowRef}`'s. A release line's queue only runs the line's own workflow; change it on the line first.", ct: ct);
                return false;
        }
        return true;
    }

    /// <summary>
    /// §0 D65 (b): the prepared commit onto the queue branch, rebuilt by the writer from the prepare's own fields and
    /// checked against <see cref="MergeQueueEntry.PreparedSha"/>, under a lease on what this run pushed there before.
    /// True: the branch holds it; false: the entry was evicted, restarted, or sent to reset the branch.
    /// </summary>
    private async Task<bool> PushQueueBranchAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (!writer.IsConfigured)
        {
            await EvictAsync(context, entry, "writer-unavailable", "This server's git writer is not configured (MergeQueue:GitWriterUrl).", ct: ct);
            return false;
        }
        // T9 (§0 D59): the queue branch is in the base repository. It carries workflow files only when O22's bypass role
        // let a same-repository change under .github/workflows/ through to the dispatch.
        var workflowFiles = entry.WorkflowPaths.Any(MergeQueueWorkflowGuard.IsWorkflowFile);
        // O25, §0 D67: the writer is told where the head lives, and refuses a fork's .github change on its own.
        if (await WriterJobAsync(context, entry, pullRequest: null, workflowFiles,
                (access, credential) => writer.PushQueueBranchAsync(new GitWriterQueueBranchRequest(
                    PrepareRequest(context, entry, access, credential, entry.BaseSha), entry.PreparedSha!, entry.QueueBranch, entry.QueueBranchSha, entry.IsFork), ct), ct) is not { } result)
            return false;
        switch (result.Outcome)
        {
            case GitWriterOutcomes.Pushed:
                entry.QueueBranchSha = entry.PreparedSha;
                if (result.Reason == GitWriterReasons.AlreadyPushed)
                    entry.Note(Now, $"{entry.QueueBranch} already held {Short(entry.PreparedSha)}: an earlier attempt's push");
                return true;
            case GitWriterOutcomes.ForkTouchesWorkflows:
                // The plan never dispatches this (MergeQueueWorkflowGuard); the writer's own line held where it did.
                logger.LogError("Merge queue: the git writer refused to push a fork's .github change to {Branch} in {Repository}; the plan let it through",
                    entry.QueueBranch, context.Repository.FullName);
                await EvictAsync(context, entry, ForkTouchesWorkflows,
                    ForkTouchesWorkflowsMessage(entry, "The git writer refused the push, so nothing was pushed")
                    + (result.Detail is { Length: > 0 } detail ? $"\n\n{detail}" : string.Empty),
                    result.Paths, ct: ct);
                return false;
            case GitWriterOutcomes.QueueBranchMoved:
                Transition(entry, EMergeQueueEntryState.Preparing, $"{entry.QueueBranch} is out of step; resetting it");
                await ScheduleAsync(entry, EMergeQueueStep.ResetQueueBranch, null, ct);
                return false;
            // O35 #4: another resolver or git version builds another commit; that is the writer's change, not the PR's.
            case GitWriterOutcomes.PreparedDiffers when ResolverChanged(entry, result.ResolverVersion):
                await RestartAsync(context, entry, $"the git writer's resolver changed since the prepare ({entry.ResolverVersion} → {result.ResolverVersion}); rebasing again.", ct);
                return false;
            case GitWriterOutcomes.PreparedDiffers:
                await EvictAsync(context, entry, "prepared-differs", $"The git writer rebuilt the prepared commit for `{entry.QueueBranch}` and got another one: {result.Detail}", ct: ct);
                return false;
            case GitWriterOutcomes.HeadMismatch:
                await EvictAsync(context, entry, "author-push", $"The pull request's head is no longer the queued commit `{Short(entry.ExpectedHeadSha)}`. Queue it again to merge the new one.", ct: ct);
                return false;
            case GitWriterOutcomes.BaseMoved:
                await RestartAsync(context, entry, $"the base the prepared commit was built on is gone from {entry.BaseBranch}; rebasing again.", ct);
                return false;
            case GitWriterOutcomes.Evicted:
                await EvictWriterAsync(context, entry, result.Reason, result.Detail, result.Paths, ct);
                return false;
            case GitWriterOutcomes.PushRejected:
                await EvictAsync(context, entry, "push-rejected", $"The forge refused the push to `{entry.QueueBranch}`: {result.Detail}", ct: ct);
                return false;
            default:
                throw new GitWriterUnavailableException($"The git writer answered the queue-branch push with {result.Outcome}: {result.Detail}");
        }
    }

    /// <summary>
    /// O35 #4: the writer answered <c>prepared-differs</c> under another resolver version than the prepare's (a deploy of
    /// the writer between the jobs). Both must be known: an older writer that says nothing still evicts, as before.
    /// </summary>
    internal static bool ResolverChanged(MergeQueueEntry entry, string? now)
        => entry.ResolverVersion is { } then && now is not null && !string.Equals(then, now, StringComparison.Ordinal);

    /// <summary>§0 D65: why the queue will not push this fork's commit to its queue branch, and what to change.</summary>
    private string ForkRefusal(MergeQueueEntry entry, IReadOnlyList<ForkGuardFinding> findings)
    {
        const int shown = 10;
        var list = string.Join("\n", findings.Take(shown).Select(f => $"- {f}"));
        if (findings.Count > shown)
            list += $"\n- and {findings.Count - shown} more.";
        var guide = GuideUrl("regenerate") is { } url ? $"the [setup guide]({url})" : "the merge queue's setup guide (\"The regenerate workflow\")";
        return $"The pull request comes from a fork and needs the regenerate workflow, so the queue would have to push the fork's code to `{entry.QueueBranch}` "
               + "in this repository first. It does that only when nothing there can run that code with this repository's secrets, and these "
               + $"workflows could:\n{list}\n\nFix them, then queue it again; {guide} shows a safe setup.";
    }

    /// <summary>A section of the setup guide (<c>/merge-queue/setup#…</c>); null unless the base URL is https.</summary>
    private string? GuideUrl(string anchor)
    {
        var baseUrl = configuration["Coverage:BaseUrl"];
        if (baseUrl is null || !Uri.TryCreate(baseUrl, UriKind.Absolute, out var root) || root.Scheme != Uri.UriSchemeHttps) return null;
        return $"{baseUrl.TrimEnd('/')}/merge-queue/setup#{anchor}";
    }

    private async Task OnRunAsync(Context context, MergeQueueEntry entry, bool fromPoll, CancellationToken ct)
    {
        if (entry.PendingDispatch() is not { RunId: { } runId } pending) return;
        // D14 and D53: the hook marks the run finished on its own completion, and succeeded only on the prepared commit.
        var observation = await hook.ObserveAsync(Saga(context, entry), pending, entry.PreparedSha!, fromPoll, ct);
        var run = observation.Run;
        switch (observation.Verdict)
        {
            case EWorkflowHookRunVerdict.Running:
                return;
            case EWorkflowHookRunVerdict.Missing:
                await EvictAsync(context, entry, "regenerate-missing", $"The regenerate run {runId} of `{pending.Workflow}` no longer exists.", ct: ct);
                return;
            case EWorkflowHookRunVerdict.WrongCommit:
                await EvictAsync(context, entry, "regenerate-wrong-commit", $"The regenerate run of `{pending.Workflow}` built `{Short(run!.HeadSha)}`, not the prepared `{Short(entry.PreparedSha)}`.", ct: ct);
                return;
            case EWorkflowHookRunVerdict.Failed:
                await EvictAsync(context, entry, "regenerate-failed",
                    $"The regenerate run of `{pending.Workflow}` finished `{run!.Conclusion ?? "without a conclusion"}`{(run.HtmlUrl is { } url ? $": {url}" : ".")} Regenerate by hand and queue it again.", ct: ct);
                return;
        }
        if (run is null) return;

        // O36: the next workflow runs on the same queue commit; the publish applies every run's patch.
        if (entry.Dispatches.Count < entry.RegenerateWorkflows.Count)
        {
            Transition(entry, EMergeQueueEntryState.Preparing, $"regenerate run {run.Id} of {pending.Workflow} succeeded; dispatching {entry.RegenerateWorkflows[entry.Dispatches.Count]}");
            await ScheduleAsync(entry, EMergeQueueStep.Dispatch, null, ct);
            return;
        }
        Transition(entry, EMergeQueueEntryState.Publishing, entry.Dispatches.Count == 1
            ? $"regenerate run {run.Id} succeeded"
            : $"regenerate run {run.Id} of {pending.Workflow} succeeded; all {entry.Dispatches.Count} regenerate runs succeeded");
        await ScheduleAsync(entry, EMergeQueueStep.Publish, null, ct);
    }

    // ═══ Step 3: publish (T3, T4, O3) ═══════════════════════════════════════════════════════════════

    private async Task PublishAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        var repository = context.Repository;
        // An unknown head is the writer's call here (§0 D52): it may be the commit an earlier attempt published.
        var pull = await ReadPullRequestAsync(context, entry, ct, headJudgedByWriter: true);
        if (pull is null) return;

        // The contract of .github/actions/spark-regenerate (D35): a green run with an empty patch means nothing to
        // regenerate; a missing artifact means the step did not do its job.
        // O36: every run uploads its own patch; the writer applies them together, in the runs' (ordinal) order.
        var patches = new List<GitWriterPatch>();
        foreach (var run in entry.Dispatches.Where(d => d.RunId is not null))
        {
            var artifact = await hook.DownloadArtifactAsync(Saga(context, entry), run.RunId!.Value, options.Value.PatchArtifactName, options.Value.MaxPatchBytes, ct);
            if (artifact.Outcome != EForgeArtifactOutcome.Ok)
            {
                await EvictAsync(context, entry, "regenerate-artifact",
                    $"The regenerate run of `{run.Workflow}` left an unusable `{options.Value.PatchArtifactName}` artifact ({artifact.Outcome}): {artifact.Detail}", ct: ct);
                return;
            }
            patches.Add(new GitWriterPatch(run.Workflow, artifact.Content is { Length: > 0 } bytes ? Convert.ToBase64String(bytes) : string.Empty));
        }
        // One run sends the single patch every writer reads; more need a writer that combines them (O36).
        string? patch = patches.Count == 1 && patches[0].Patch.Length > 0 ? patches[0].Patch : null;
        var regenerated = patches.Any(p => p.Patch.Length > 0);

        if (!writer.IsConfigured)
        {
            await EvictAsync(context, entry, "writer-unavailable", "This server's git writer is not configured (MergeQueue:GitWriterUrl).", ct: ct);
            return;
        }
        // T4, O37: the snapshot's regeneratedPaths plus the concrete files a default or preset rule resolved for this entry.
        if (MergeQueueWorkflowGuard.PublishRegeneratedPaths(entry.Config, entry.Resolutions) is not { } regeneratedPaths)
        {
            await EvictAsync(context, entry, RegeneratedPathsCap, RegeneratedPathsCapMessage(entry), entry.ResolvedPaths, ct: ct);
            return;
        }
        // T9 (§0 D59, D71): the workflow permission only where it can matter, a same-repository change to the workflows.
        // §0 D65: the writer rebuilds the prepared commit from the prepare's own fields (the queue branch exists only when a
        // dispatch needed it) and publishes only when it is PreparedSha; the lease is the head the prepare was built from.
        if (await WriterJobAsync(context, entry, pull, PublishPushesWorkflowChanges(entry), (access, credential) => writer.PublishAsync(new GitWriterPublishRequest(
                Prepare: PrepareRequest(context, entry, access, credential, entry.BaseSha),
                PreparedSha: entry.PreparedSha!,
                PushUrl: entry.IsFork ? access.PushUrl : null,
                PrBranch: entry.HeadBranch,
                Patch: patch,
                RegeneratedPaths: regeneratedPaths)
            {
                Patches = patches.Count > 1 ? patches : null,
            }, ct), ct) is not { } result)
            return;

        switch (result.Outcome)
        {
            case GitWriterOutcomes.Published when result.FinalSha is { } final:
                entry.FinalSha = final;
                entry.ExpectedHeadSha = final;
                Remember(entry, final);
                await EnterAwaitingChecksAsync(context, entry, $"published {Short(final)}{(regenerated ? " with the regenerated files" : string.Empty)}"
                    + (result.Reason == GitWriterReasons.AlreadyPushed ? " (found on the branch: an earlier attempt's push)" : string.Empty), ct);
                break;

            case GitWriterOutcomes.BranchMoved:
                await EvictAsync(context, entry, "author-push", $"The pull request's branch moved during the queue run. {result.Detail}", ct: ct);
                break;

            case GitWriterOutcomes.BaseMoved:
                await RestartAsync(context, entry, $"the base the prepared commit was built on is gone from {entry.BaseBranch}; rebasing again.", ct);
                break;

            // O35 #4: another resolver or git version builds another commit; that is the writer's change, not the PR's.
            case GitWriterOutcomes.PreparedDiffers when ResolverChanged(entry, result.ResolverVersion):
                await RestartAsync(context, entry, $"the git writer's resolver changed since the prepare ({entry.ResolverVersion} → {result.ResolverVersion}); rebasing again.", ct);
                break;

            case GitWriterOutcomes.PreparedDiffers:
                await EvictAsync(context, entry, "prepared-differs", $"The git writer rebuilt the prepared commit to publish it and got another one: {result.Detail}", ct: ct);
                break;

            case GitWriterOutcomes.Evicted:
                await EvictWriterAsync(context, entry, result.Reason, result.Detail, result.Paths, ct);
                break;

            // O36: two workflows' patches changed one path differently; neither saw the other's change.
            case GitWriterOutcomes.PatchRejected when result.Reason == GitWriterReasons.Overlap:
                await EvictAsync(context, entry, "regenerate-overlap",
                    $"Two regenerate workflows ({string.Join(", ", entry.RegenerateWorkflows)}) changed the same file differently, and the queue cannot tell which change is right. "
                    + $"Give the file to one workflow (its rule's `action`), or regenerate by hand and queue it again. {result.Detail}", result.Paths, ct: ct);
                break;

            // §10.4: after the apply, a file fails a validator of its autoResolve rule.
            case GitWriterOutcomes.PatchRejected when result.Reason == GitWriterReasons.InvalidContent:
                await EvictAsync(context, entry, "patch-rejected",
                    $"The regenerated file is not valid for its type ({result.Reason}): {result.Detail} Fix the regenerate step, or regenerate by hand and queue it again.", result.Paths, ct: ct);
                break;

            case GitWriterOutcomes.PatchRejected:
                await EvictAsync(context, entry, "patch-rejected",
                    $"The regenerate patch was refused ({result.Reason}): it may only touch `regeneratedPaths`, as plain text files. {result.Detail}", result.Paths, ct: ct);
                break;

            // §0 D69, D71: the App may push to a fork through "Allow edits by maintainers" (S6, measured live), but GitHub
            // never lets it create or update a workflow file the fork has on no branch, whatever the token asks for. Only a
            // person can bring those files into the branch, so that refusal gets its own reason and says how.
            case GitWriterOutcomes.PushRejected when entry.IsFork && IsForkWorkflowRefusal(result.Detail):
                await EvictAsync(context, entry, ForkWorkflowUpdateNeeded, ForkWorkflowUpdateNeededMessage(entry, result.Detail), ct: ct);
                break;

            case GitWriterOutcomes.PushRejected when entry.IsFork:
                await EvictAsync(context, entry, "fork-push-rejected", $"GitHub refused the push to the fork's branch: {result.Detail}", ct: ct);
                break;

            case GitWriterOutcomes.PushRejected:
                await EvictAsync(context, entry, "push-rejected", $"The forge refused the push to `{entry.HeadBranch}`: {result.Detail}", ct: ct);
                break;

            default:
                throw new GitWriterUnavailableException($"The git writer answered publish with {result.Outcome}: {result.Detail}");
        }
    }

    /// <summary>§0 D71: a fork's publish GitHub refused because it would write workflow files the fork lacks (D69).</summary>
    internal const string ForkWorkflowUpdateNeeded = "fork-workflow-update-needed";

    /// <summary>
    /// GitHub's refusal of an App's push that creates or updates a workflow file, as git prints the remote's reason in the
    /// writer's push-rejected detail: "refusing to allow a GitHub App to create or update workflow `&lt;path&gt;` without
    /// `workflows` permission" (§0 D69, measured live). For a fork it means a file the fork has on no branch, which no
    /// token scoped to the base repository can write: GitHub evaluates the permission against the fork.
    /// </summary>
    internal static bool IsForkWorkflowRefusal(string? detail)
        => detail?.Contains("refusing to allow a GitHub App to create or update workflow", StringComparison.OrdinalIgnoreCase) == true;

    /// <summary>What a person does about <see cref="ForkWorkflowUpdateNeeded"/>: GitHub's own "Update branch" (or merging the
    /// base into the branch) brings the workflow files in as their push, and the next run publishes without writing any.</summary>
    private static string ForkWorkflowUpdateNeededMessage(MergeQueueEntry entry, string? detail)
        => (entry.BaseChangedWorkflows
               ? $"`{entry.BaseBranch}` changed workflow files that the fork's branch does not have yet, "
               : "The rebased commit carries workflow files that the fork's branch does not have yet, ")
           + "and GitHub does not let an App write workflow files into a fork, whatever its permissions. "
           + $"Click \"Update branch\" on the pull request (or merge `{entry.BaseBranch}` into the branch), then queue it again."
           + (detail is { Length: > 0 } text ? $"\n\nGitHub: {text}" : string.Empty);

    // ═══ Step 4: checks (O12, D9, D41) ══════════════════════════════════════════════════════════════

    private async Task EnterAwaitingChecksAsync(Context context, MergeQueueEntry entry, string why, CancellationToken ct)
    {
        if (await TrialPickRefusedAsync(context, entry, ct)) return;
        Transition(entry, EMergeQueueEntryState.AwaitingChecks, why);
        await ScheduleAsync(entry, EMergeQueueStep.PollChecks, ChecksPollInterval, ct);
        await ScheduleAsync(entry, EMergeQueueStep.Timeout, TimeSpan.FromMinutes(entry.Config.ChecksTimeoutMinutes), ct);
        await PublishCheckAsync(context, entry, ct);
        await EvaluateChecksAsync(context, entry, fromPoll: false, ct);
    }

    /// <summary>
    /// Segment G (owner, 2026-11-11: "In the queue, pre-merge"): once the commit to merge into the default branch is known,
    /// its backports onto the labelled lines are tried, so a conflict is said while the checks run rather than after the
    /// merge. <c>warn</c> comments and goes on; <c>refuse</c> evicts. Each commit is tried once. A trial that cannot run
    /// lets the merge go on: the backport after it reports what the trial would have.
    /// </summary>
    private async Task<bool> TrialPickRefusedAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.FinalSha is not { } commit || entry.BaseSha is not { } baseSha
            || !string.Equals(entry.BaseBranch, context.Repository.DefaultBranch, StringComparison.Ordinal)
            || string.Equals(entry.TrialPickedSha, commit, StringComparison.OrdinalIgnoreCase))
            return false;
        entry.TrialPickedSha = commit;

        PackageVersioning.BackportTrialVerdict? verdict;
        try
        {
            verdict = await trialPicks.RunAsync(context.Repository, entry.Number, baseSha, commit, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Merge queue: the trial pick of #{Number} in {Repository} could not run", entry.Number, context.Repository.FullName);
            return false;
        }
        if (verdict is null) return false;

        if (verdict.Refuse)
        {
            await EvictAsync(context, entry, "trial-pick", verdict.Message, verdict.Paths, ct: ct);
            return true;
        }
        entry.Note(Now, $"trial pick: the backport would conflict on {verdict.Paths.Count} path(s)");
        await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number, verdict.Message, ct), "trial-pick comment");
        return false;
    }

    private async Task EvaluateChecksAsync(Context context, MergeQueueEntry entry, bool fromPoll, CancellationToken ct)
    {
        var state = await context.Queue.GetCheckStateAsync(context.Repository, entry.FinalSha!, ct);
        await RecordReportedChecksAsync(context,
            state.CheckRuns
                .Select(run => new ForgeCheck
                {
                    Name = run.Name,
                    Kind = EForgeCheckKind.CheckRun,
                    AppSlug = run.AppSlug,
                    AppId = run.AppId,
                })
                .Concat(state.Statuses.Select(status => new ForgeCheck
                {
                    Name = status.Context,
                    Kind = EForgeCheckKind.Status,
                })), ct);
        var gate = CheckGate.Evaluate(state, entry.Config.CheckExclusions, entry.RequiredChecks, entry.ExpectedChecks);
        gate = await StuckAsync(context, entry, state, gate, ct);

        switch (gate.Verdict)
        {
            case ECheckVerdict.Passed:
                Transition(entry, EMergeQueueEntryState.Merging, $"checks passed on {Short(entry.FinalSha)}");
                await ScheduleAsync(entry, EMergeQueueStep.Merge, null, ct);
                await PublishCheckAsync(context, entry, ct);
                return;

            // Segment F (Q8): a backport that would be held gets one automatic re-run before anyone is asked, even under
            // `retryFlaky: 0`.
            case ECheckVerdict.Failed when entry.CheckRetries < entry.Config.RetryFlaky
                || (entry.CheckRetries == 0 && entry.Config.RetryFlaky == 0 && await HoldsAsync(context, entry, ct)):
                // D9: the re-run waits until nothing else is running. GitHub refuses to re-run a job while its
                // workflow run is still in progress (403 "The workflow run containing this job is already running",
                // PR #579, 2026-11-06), which the forge reads as a missing permission and evicted the entry.
                if (gate.Pending.Count > 0 || gate.PendingSuites.Count > 0)
                {
                    if (fromPoll) await ScheduleAsync(entry, EMergeQueueStep.PollChecks, ChecksPollInterval, ct);
                    return;
                }
                // D9: one more chance for each failed check run; a commit status cannot be re-run. All in one call, so the
                // forge can re-run the jobs of one workflow run together (#589).
                var rerun = await context.Queue.RerunChecksAsync(context.Repository,
                    [.. state.CheckRuns.Where(r => gate.Failed.Contains(r.Name) && CheckGate.ReadRun(r.Status, r.Conclusion) == ECheckVerdict.Failed)], ct);
                if (rerun > 0)
                {
                    entry.CheckRetries++;
                    entry.Note(Now, $"re-running {rerun} failed check(s): {string.Join(", ", gate.Failed)}");
                    if (fromPoll) await ScheduleAsync(entry, EMergeQueueStep.PollChecks, ChecksPollInterval, ct);
                    return;
                }
                goto case ECheckVerdict.Failed;

            case ECheckVerdict.Failed:
                await EvictAsync(context, entry, "checks-failed",
                    $"Checks failed on `{Short(entry.FinalSha)}`: {string.Join(", ", gate.Failed.Select(f => $"`{f}`"))}.", ct: ct, holdable: true);
                return;

            default:
                if (fromPoll) await ScheduleAsync(entry, EMergeQueueStep.PollChecks, ChecksPollInterval, ct);
                return;
        }
    }

    private async Task TimeoutAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.State == EMergeQueueEntryState.Regenerating)
        {
            await EvictAsync(context, entry, "regenerate-timeout",
                $"The regenerate run{(entry.PendingDispatch() is { } pending ? $" of `{pending.Workflow}`" : string.Empty)} did not finish within {entry.Config.PostRebaseTimeoutMinutes} minutes (`postRebaseTimeout`).", ct: ct);
            return;
        }

        // One last look, in case the final webhook was lost; only a check that is still pending times out.
        var generation = entry.Generation;
        await EvaluateChecksAsync(context, entry, fromPoll: false, ct);
        if (entry.State == EMergeQueueEntryState.AwaitingChecks && entry.Generation == generation)
            await EvictAsync(context, entry, "checks-timeout", entry.StuckChecks.Count > 0
                // #714 Dec7: a check that never reported is named, with the rule that waits for it, not "did not finish".
                ? $"Checks on `{Short(entry.FinalSha)}` never reported within {entry.Config.ChecksTimeoutMinutes} minutes (`checks.timeout`), although every other check finished:\n\n"
                    + MissingList(entry.StuckChecks) + "\n\n" + StuckAdvice(entry)
                : $"Checks on `{Short(entry.FinalSha)}` did not finish within {entry.Config.ChecksTimeoutMinutes} minutes (`checks.timeout`).", ct: ct, holdable: true);
    }

    // ═══ Step 4b: a check that never reports (#714) ═════════════════════════════════════════════════

    /// <summary>
    /// #714: the gate waits for nothing but names that never reported (C1, <see cref="CheckGateResult.Stuck"/>). While it
    /// does, at every look:
    /// <list type="bullet">
    /// <item>a required name sends the queue back to the branch's rules (C2, Dec7): a fixed ruleset frees the entry at
    /// once, whoever fixed it, since GitHub tells an App without Administration nothing about ruleset edits;</item>
    /// <item>once it held for a poll interval, an expected name a GitHub Actions run reported is dropped when the base changed
    /// its workflows (C4, Dec9, S3's rule). A required name, a commit status or another App's run is never dropped;</item>
    /// <item>the check run names what it waits for and why (C3), and once it held for a poll interval the pull request gets
    /// one comment (Dec8) and a required name becomes a notice for the managers' bell (Dec5).</item>
    /// </list>
    /// The 60-minute timeout stays (Dec7: no early eviction): a workflow started by <c>workflow_run</c>, or an outside
    /// status, may legitimately come late.
    /// </summary>
    /// <returns>The gate to act on: evaluated again when the rules or the expected names changed.</returns>
    private async Task<CheckGateResult> StuckAsync(Context context, MergeQueueEntry entry, ForgeCheckState state, CheckGateResult gate, CancellationToken ct)
    {
        if (!gate.Stuck)
        {
            await UnstickAsync(context, entry, gate, ct);
            return gate;
        }

        // Held: stuck at an earlier look a poll interval ago as well (S3's condition 4). A workflow that workflow_run starts
        // shows its suite only once the run that triggers it has completed, so for a moment every suite can look done.
        var held = entry.StuckSinceUtc is { } since && Now - since >= ChecksPollInterval;
        entry.StuckSinceUtc ??= Now;

        // C2: only a required name can be freed by the rules, so only then are they read again (about 3 calls).
        ForgeBranchRules? rules = null;
        if (gate.Missing.Any(name => entry.RequiredChecks.Contains(name, StringComparer.Ordinal)))
        {
            rules = await ReadRulesQuietlyAsync(context, entry, ct);
            if (rules is not null)
            {
                List<string> required = [.. rules.RequiredChecks.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)];
                if (!required.SequenceEqual(entry.RequiredChecks, StringComparer.Ordinal))
                {
                    entry.Note(Now, $"the branch's required checks changed: {Changes(entry.RequiredChecks, required)}");
                    entry.RequiredChecks = required;
                }
            }
        }

        // C4 (Dec9): S3's four conditions. Condition 3 is gate.Stuck, 4 is held.
        if (held && entry.BaseChangedWorkflows)
        {
            List<string> stale = [.. gate.Missing.Where(name => !entry.RequiredChecks.Contains(name, StringComparer.Ordinal)
                && entry.ExpectedCheckApps.TryGetValue(name, out var app) && app == CheckGate.WorkflowRunsAppSlug)];
            if (stale.Count > 0)
            {
                entry.ExpectedChecks.RemoveAll(name => stale.Contains(name, StringComparer.Ordinal));
                entry.DroppedExpectedChecks.AddRange(stale.Where(name => !entry.DroppedExpectedChecks.Contains(name, StringComparer.Ordinal)));
                entry.Note(Now, $"no longer waiting for {Names(stale)}: reported on the queued head, and gone since `{entry.BaseBranch}` changed its workflows");
            }
        }

        var again = CheckGate.Evaluate(state, entry.Config.CheckExclusions, entry.RequiredChecks, entry.ExpectedChecks);
        if (!again.Stuck)
        {
            if (rules is not null)
                await notices.ResolveFixedAsync(context.Repository, entry.BaseBranch, rules, ct);
            await UnstickAsync(context, entry, again, ct, changed: true);
            return again;
        }

        var missing = MissingChecks(entry, again.Missing, rules);
        var changed = !SameMissing(entry.StuckChecks, missing);
        entry.StuckChecks = missing;

        if (held && !entry.StuckCommented)
        {
            entry.StuckCommented = true;
            changed = true;
            List<string> required = [.. missing.Where(m => m.Required).Select(m => m.Name)];
            if (required.Count > 0)
                await notices.RaiseMissingCheckAsync(context.Repository, entry.BaseBranch, required,
                    [.. state.CheckRuns.Select(run => run.Name).Concat(state.Statuses.Select(status => status.Context)).Where(name => name != CheckGate.QueueCheckName)],
                    entry.Number, ct);
            entry.Note(Now, $"stuck on {Names(missing.Select(m => m.Name))}, which never reported; commented on the pull request");
            await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number, StuckComment(entry), ct), "stuck comment");
        }
        if (changed)
            await PublishCheckAsync(context, entry, ct);
        return again;
    }

    /// <summary>
    /// The required checks pinned to one App (GitHub's <c>integration_id</c>) that only other Apps reported on the final
    /// commit, each with the App that did (#714 Dec4, Dec5). Empty when there are none or the forge would not answer.
    /// </summary>
    private async Task<IReadOnlyDictionary<string, long>> PinMismatchesAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.FinalSha is not { Length: > 0 } sha || await ReadRulesQuietlyAsync(context, entry, ct) is not { } rules)
            return new Dictionary<string, long>();
        var pinned = rules.RequiredCheckSources().Where(source => source.Check.IntegrationId is not null).ToList();
        if (pinned.Count == 0) return new Dictionary<string, long>();

        ForgeCheckState state;
        try
        {
            state = await context.Queue.GetCheckStateAsync(context.Repository, sha, ct);
        }
        catch (Exception ex) when (ex is ForgeAccessDeniedException || IsTransient(ex, ct))
        {
            logger.LogWarning(ex, "Merge queue: could not read the checks of {Sha} in {Repository} for their App pins", Short(sha), context.Repository.FullName);
            return new Dictionary<string, long>();
        }

        var mismatches = new SortedDictionary<string, long>(StringComparer.Ordinal);
        foreach (var source in pinned)
        {
            var runs = state.CheckRuns.Where(run => run.Name == source.Check.Context).ToList();
            if (runs.Count > 0 && runs.All(run => run.AppId is { } app && app != source.Check.IntegrationId))
                mismatches[source.Check.Context] = runs[0].AppId!.Value;
        }
        return mismatches;
    }

    /// <summary>The gate is no longer stuck: the check run's title goes back. A verdict publishes its own check, so only a wait republishes here.</summary>
    private async Task UnstickAsync(Context context, MergeQueueEntry entry, CheckGateResult gate, CancellationToken ct, bool changed = false)
    {
        if (entry.StuckSinceUtc is null && entry.StuckChecks.Count == 0 && !changed) return;
        var shown = entry.StuckChecks.Count > 0;
        entry.StuckSinceUtc = null;
        entry.StuckChecks = [];
        if (gate.Verdict == ECheckVerdict.Pending && (shown || changed))
            await PublishCheckAsync(context, entry, ct);
    }

    /// <summary>The branch's rules, or null when the forge would not answer now: the stuck entry keeps what it had and asks again at its next look.</summary>
    private async Task<ForgeBranchRules?> ReadRulesQuietlyAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        try
        {
            return await context.Queue.GetBranchRulesAsync(context.Repository, entry.BaseBranch, ct);
        }
        catch (Exception ex) when (ex is ForgeAccessDeniedException || IsTransient(ex, ct))
        {
            logger.LogWarning(ex, "Merge queue: could not read the rules of {Branch} in {Repository} again", entry.BaseBranch, context.Repository.FullName);
            return null;
        }
    }

    /// <summary>Each missing name with the rule that waits for it (C3): the rules just read when there are any, else what the entry knows.</summary>
    private static List<MergeQueueMissingCheck> MissingChecks(MergeQueueEntry entry, IReadOnlyList<string> missing, ForgeBranchRules? rules)
    {
        var sources = rules?.RequiredCheckSources() ?? [];
        var result = new List<MergeQueueMissingCheck>();
        foreach (var name in missing)
        {
            var from = sources.Where(source => source.Check.Context == name).ToList();
            if (from.Count > 0)
                result.AddRange(from.Select(source => new MergeQueueMissingCheck
                {
                    Name = name,
                    Required = true,
                    RulesetId = source.RulesetId,
                    RulesetName = source.RulesetName,
                    BranchProtection = source.RulesetId is null,
                }));
            else
                result.Add(new MergeQueueMissingCheck
                {
                    Name = name,
                    Required = entry.RequiredChecks.Contains(name, StringComparer.Ordinal),
                });
        }
        return result;
    }

    private static bool SameMissing(IReadOnlyList<MergeQueueMissingCheck> a, IReadOnlyList<MergeQueueMissingCheck> b)
        => a.Count == b.Count && a.Zip(b).All(pair => pair.First.Name == pair.Second.Name && pair.First.Source() == pair.Second.Source());

    /// <summary>One line per missing name: "- `name`: required by ruleset 'x' (id)".</summary>
    internal static string MissingList(IEnumerable<MergeQueueMissingCheck> missing)
        => string.Join("\n", missing.Select(m => $"- `{m.Name}`: {m.Source()}"));

    /// <summary>
    /// #714 Dec8: the one comment of a stuck entry. "Hasn't reported", never "doesn't exist": the queue never reads the
    /// workflow files, so it cannot know a job is gone.
    /// </summary>
    private string StuckComment(MergeQueueEntry entry)
        => $"The merge queue is waiting for checks that haven't reported on `{Short(entry.FinalSha)}`, although every other check has finished:\n\n"
           + MissingList(entry.StuckChecks) + "\n\n"
           + StuckAdvice(entry) + "\n\n"
           + $"If nothing changes, the queue removes this pull request at {entry.StateChangedAtUtc.AddMinutes(entry.Config.ChecksTimeoutMinutes):yyyy-MM-dd HH:mm} UTC (`checks.timeout`, {entry.Config.ChecksTimeoutMinutes} minutes).";

    /// <summary>What the people reading the comment, the check run or the eviction can do about a check that never reports.</summary>
    private static string StuckAdvice(MergeQueueEntry entry)
    {
        var advice = new List<string>();
        // D3: the likeliest cause, when this pull request is the one that touched the workflows.
        if (entry.WorkflowPaths.Any(MergeQueueWorkflowGuard.IsWorkflowFile))
            advice.Add("This pull request changes workflow files: a job it renamed, joined or split may still be required under its old name.");
        if (entry.StuckChecks.Any(m => m.Required))
            advice.Add("The repository's managers are notified in CodeCoverage. Running \"Set up rulesets\" there brings the rulesets in line, "
                + "and the queue picks the fix up by itself at its next look, every two minutes.");
        if (entry.StuckChecks.Any(m => !m.Required))
            advice.Add("A check that reported on the pull request before it was queued is waited for until it reports on the queue's commit too."
                + (entry.RequiredChecks.Count == 0 ? " " + ExpectedNameFix : string.Empty));
        return string.Join("\n\n", advice);
    }

    /// <summary>
    /// #809 D3: the generic way out of a wait for a name the queued head carried, whatever the check is called. Such a name
    /// is expected only on a branch that requires no check (D1).
    /// </summary>
    internal const string ExpectedNameFix = "The branch requires no check, so every check on the queued head is waited for, "
        + "even one that something other than a push started (a label, an edit, a review) and that will not report again. "
        + "Make the branch require the checks the queue must wait for; one summary job that depends on the others is enough, "
        + "and \"Set up rulesets\" in CodeCoverage writes that ruleset. The queue then waits for those instead.";

    private static string Names(IEnumerable<string> names) => string.Join(", ", names.Distinct(StringComparer.Ordinal).Select(name => $"`{name}`"));

    private static string Changes(IReadOnlyCollection<string> before, IReadOnlyCollection<string> after)
    {
        var added = after.Where(name => !before.Contains(name, StringComparer.Ordinal)).ToList();
        var dropped = before.Where(name => !after.Contains(name, StringComparer.Ordinal)).ToList();
        return string.Join("; ", new[]
        {
            added.Count > 0 ? $"added {Names(added)}" : null,
            dropped.Count > 0 ? $"dropped {Names(dropped)}" : null,
        }.OfType<string>());
    }

    // ═══ Step 5: merge (O9, D13, D17, O18) ══════════════════════════════════════════════════════════

    private async Task MergeAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        var repository = context.Repository;

        // O9: the role is checked again right before the merge; a revoked role evicts.
        var role = await ActorRoleAsync(context, entry.EnqueuedBy, entry.EnqueuedVia, ct);
        if (role < EForgeRepositoryRole.Write)
        {
            await EvictAsync(context, entry, "role-revoked", $"@{entry.EnqueuedBy}, who queued this pull request, no longer has write access.", ct: ct);
            return;
        }

        // O22, like O9: the bypass role is re-read here. What it let through the dispatch is evicted once the role no longer
        // reaches it; without it, the approval floor applies again.
        var bypass = Bypasses(role, entry.Config.BypassRole);
        if (entry.WorkflowGuardBypassed && !bypass)
        {
            await EvictAsync(context, entry, "bypass-revoked",
                $"@{entry.EnqueuedBy} no longer has the role that let this pull request's `.github/` change run with the regenerate workflow. Queue it again.", ct: ct);
            return;
        }

        // O11 again (§0 D61), like O9's role: an approval withdrawn or dismissed since enqueue, or a writer's request for
        // changes, ends the run before anything is merged.
        if (!bypass && await ApprovalFloorRefusalAsync(context, entry, ct) is { } floor)
        {
            await EvictAsync(context, entry, "approval-withdrawn", $"Checked again right before the merge: {floor.Message}", ct: ct);
            return;
        }

        var pull = await ReadPullRequestAsync(context, entry, ct);
        if (pull is null) return;

        var baseSha = await context.Queue.GetBranchHeadAsync(repository, entry.BaseBranch, ct);
        if (!string.Equals(baseSha, entry.BaseSha, StringComparison.OrdinalIgnoreCase))
        {
            await RestartAsync(context, entry, $"{entry.BaseBranch} moved to {Short(baseSha)} before the merge; rebasing again.", ct);
            return;
        }

        // §0 D60: GitHub builds the merged commit from these, not from the branch's commit, so the trailers go here too.
        var request = await context.Queue.RequestMergeAsync(repository, entry.Number, entry.FinalSha!, EForgeMergeMethod.Squash, CommitTitle(entry), CommitBody(entry), ct);
        // Only the answer to our own request says this; a later poll of the request's status does not.
        entry.FollowsPendingRequest = request.AlreadyPending;
        await OnMergeRequestAsync(context, entry, request, ct);
    }

    private async Task PollMergeAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
    {
        if (entry.MergeRequestId is not { } requestId)
        {
            await ScheduleAsync(entry, EMergeQueueStep.Merge, null, ct);
            return;
        }
        var request = await context.Queue.GetMergeRequestStatusAsync(context.Repository, entry.Number, requestId, ct);
        await OnMergeRequestAsync(context, entry, request, ct);
    }

    private async Task OnMergeRequestAsync(Context context, MergeQueueEntry entry, ForgeMergeRequest request, CancellationToken ct)
    {
        switch (request.State)
        {
            case EForgeMergeState.Merged:
                await CompleteAsync(context, entry, request.MergeCommitSha, ct);
                break;

            // D17: a 202 is not a merge; the rules are evaluated afterwards.
            case EForgeMergeState.Pending:
                entry.MergeRequestId = request.RequestId ?? entry.MergeRequestId;
                entry.Polls++;
                if (entry.Polls > MaxMergePolls)
                {
                    await EvictAsync(context, entry, "merge-timeout", entry.FollowsPendingRequest
                        ? "A merge request for this pull request was already pending on the forge, possibly from another App or a person, and it never completed."
                        : "The forge accepted the merge request but never completed it.", ct: ct);
                    return;
                }
                await ScheduleAsync(entry, EMergeQueueStep.PollMerge, TimeSpan.FromSeconds(Math.Min(120, 15 * Math.Pow(2, Math.Min(entry.Polls - 1, 3)))), ct);
                break;

            // D17: right after our own push the forge may not have caught up; one retry after a short delay.
            case EForgeMergeState.HeadModified when entry.HeadModifiedRetries < 1:
                entry.HeadModifiedRetries++;
                entry.MergeRequestId = null;
                entry.Note(Now, "the forge answered \"head branch was modified\"; retrying once");
                await ScheduleAsync(entry, EMergeQueueStep.Merge, HeadModifiedRetryDelay, ct);
                break;

            case EForgeMergeState.HeadModified:
                await EvictAsync(context, entry, "head-modified", $"The forge says the pull request's head is no longer `{Short(entry.FinalSha)}`.", ct: ct);
                break;

            // #726: the request that was pending before ours may be another App's, with rights or a head of its own, so its
            // failure decides nothing. The merge step checks everything again and asks for a merge of our own. The polls are
            // not counted from zero again, so somebody who keeps asking cannot hold the entry longer than MaxMergePolls.
            case EForgeMergeState.Failed when entry.FollowsPendingRequest:
                entry.FollowsPendingRequest = false;
                entry.MergeRequestId = null;
                entry.Note(Now, $"a merge request that was already pending failed ({request.Message ?? "no reason given"}); asking again");
                await ScheduleAsync(entry, EMergeQueueStep.Merge, null, ct);
                break;

            default:
                // #714 Dec4, Dec5: the gate ignores pins, so a pinned check another App reported passes here and GitHub
                // refuses the merge. That is drift the managers can fix with the setup, so it is named and written down.
                if (await PinMismatchesAsync(context, entry, ct) is { Count: > 0 } pins)
                {
                    await notices.RaisePinMismatchAsync(context.Repository, entry.BaseBranch, pins, entry.Number, ct);
                    await EvictAsync(context, entry, "merge-refused",
                        $"The forge refused the merge: {request.Message ?? "no reason given"}\n\n"
                        + string.Join("\n", pins.Select(pin => $"- `{pin.Key}` is required from another App than the one that reported it (App {pin.Value.ToString(CultureInfo.InvariantCulture)})."))
                        + "\n\nThe repository's managers are notified in CodeCoverage. Running \"Set up rulesets\" there pins each check to the App that reports it now; queue the pull request again after that.", ct: ct);
                    break;
                }
                await EvictAsync(context, entry, "merge-refused",
                    $"The forge refused the merge: {request.Message ?? "no reason given"}\n\nIf this branch requires approval of the most recent push or dismisses stale approvals, turn those off for branches the queue manages: the queue's own commit is the most recent push, and it evicts any push it did not make.", ct: ct);
                break;
        }
    }

    private async Task CompleteAsync(Context context, MergeQueueEntry entry, string? mergeCommitSha, CancellationToken ct)
    {
        entry.MergeCommitSha = mergeCommitSha ?? entry.MergeCommitSha;
        // §0 D94: an event without the sha still leaves the merge request to ask. Best effort: the merge happened,
        // and nothing may keep the entry from recording it.
        if (entry.MergeCommitSha is null && entry.MergeRequestId is { } requestId)
        {
            try
            {
                var request = await context.Queue.GetMergeRequestStatusAsync(context.Repository, entry.Number, requestId, ct);
                if (request.State == EForgeMergeState.Merged)
                    entry.MergeCommitSha = request.MergeCommitSha;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Merge queue: could not read the merge commit of #{Number} in {Repository}", entry.Number, context.Repository.FullName);
            }
        }
        await EndAsync(context, entry, EMergeQueueEntryState.Merged, null, ct);

        // §0 D106: the linked issues, through the outbox, so the step is queued exactly when the merge is recorded. A crash
        // before the save leaves the entry merging, and whichever of the poll or the merged event completes it queues it.
        await outbox.EnqueueAsync(new MergeQueueStepMessage
        {
            EntryId = entry.Id.Value, Run = entry.Run, Generation = entry.Generation, Step = EMergeQueueStep.CloseIssues,
        }, new BroadcastOptions { Delay = CloseIssuesDelay }, ct);
    }

    // ═══ After the merge: the linked issues (§0 D106) ═══════════════════════════════════════════════

    /// <summary>
    /// How long after the merge the queue looks at the linked issues. When GitHub closes them itself, it has by then, and
    /// the queue only closes what it left open.
    /// </summary>
    internal static readonly TimeSpan CloseIssuesDelay = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Closes the issues the merged pull request links that are still open, in the pull request's own repository, as
    /// GitHub would have on a merge into the default branch (§0 D106: it left #284 open after the queue merged #518). Best
    /// effort: the merge is recorded already and nothing here changes it. A forge failure that may pass throws, so the
    /// messaging runtime retries the step, which skips what an earlier attempt closed; a refused permission is noted, logged
    /// and said in a comment on the pull request, and not retried.
    /// </summary>
    private async Task CloseLinkedIssuesAsync(Context context, MergeQueueEntry entry, MergeQueueStepMessage step, CancellationToken ct)
    {
        if (entry.State != EMergeQueueEntryState.Merged || entry.Run != step.Run) return;
        var repository = context.Repository;
        // GitHub closes linked issues only on a merge into the default branch; the queue does no more than that.
        if (repository.DefaultBranch is null || !string.Equals(entry.BaseBranch, repository.DefaultBranch, StringComparison.Ordinal)) return;

        var closed = new List<int>();
        try
        {
            foreach (var issue in await context.Queue.GetClosingIssuesAsync(repository, entry.Number, ct))
            {
                // Another repository's issue is that repository's to close; a closed one needs nothing (and a rerun finds
                // the ones it closed before closed).
                if (!issue.IsOpen || !string.Equals(issue.RepositoryFullName, repository.FullName, StringComparison.OrdinalIgnoreCase)) continue;
                if (await context.Queue.CloseIssueAsync(repository, issue.Number, $"Closed by #{entry.Number} (merged by the merge queue).", ct))
                    closed.Add(issue.Number);
            }
        }
        catch (ForgeAccessDeniedException ex)
        {
            // Refused now, refused on every retry. The merge stands; the people who read the pull request are told.
            entry.Note(Now, $"could not close the linked issues{Closed(closed, ", after closing ")}: {ex.Message}");
            logger.LogWarning(ex, "Merge queue: could not close the issues #{Number} in {Repository} links", entry.Number, repository.FullName);
            var lacking = await AppLacksAsync(context, ex.RequiredPermission, ct);
            var url = lacking is null ? await PermissionsUrlAsync(context, ct) : null;
            await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number,
                $"The merge queue merged this pull request, but the forge refused to let it close the issues it links"
                + $"{(ex.RequiredPermission is { } p ? $" (it asks for `{p}`)" : string.Empty)}: {ex.Message}"
                + (lacking is not null ? $"\n\n{lacking}" : url is not null ? $"\n\n[Accept the App's new permissions]({url})." : string.Empty)
                + "\n\nClose them by hand.", ct), "comment");
            return;
        }

        if (closed.Count > 0)
            entry.Note(Now, $"closed the linked issues{Closed(closed, " ")}");

        static string Closed(List<int> numbers, string lead)
            => numbers.Count == 0 ? string.Empty : lead + string.Join(", ", numbers.Select(n => $"#{n.ToString(CultureInfo.InvariantCulture)}"));
    }

    // ═══ Ending a run ═══════════════════════════════════════════════════════════════════════════════

    /// <summary>Ends the run with a reason the check run and a comment carry; the label goes, the next entry starts.</summary>
    /// <param name="holdable">A failure the pull request's own branch can fix (red checks, a conflict, a push the queue did
    /// not write): on a release line, the App's backport is held instead (segment C).</param>
    private async Task EvictAsync(Context context, MergeQueueEntry entry, string reason, string message, IReadOnlyList<string>? paths = null, bool permissions = false, CancellationToken ct = default, bool holdable = false)
    {
        if ((holdable || reason == "author-push") && await HoldsAsync(context, entry, ct))
        {
            await HoldAsync(context, entry, reason, message, paths, ct);
            return;
        }
        entry.EvictionReason = reason;
        entry.EvictionPaths = [.. paths ?? []];
        if (permissions) entry.PermissionsUrl = await PermissionsUrlAsync(context, ct);
        await EndAsync(context, entry, EMergeQueueEntryState.Evicted, message, ct, offer: true);
        await BestEffortAsync(() => context.Queue.PostCommentAsync(context.Repository, entry.Number,
            $"The merge queue removed this pull request: {message}" + (entry.PermissionsUrl is { } url ? $"\n\n[Accept the App's new permissions]({url})." : string.Empty)
            + $"\n\nQueue it again with `/queue` or the `{entry.Config.Label}` label.", ct), "comment");
        logger.LogInformation("Merge queue: evicted #{Number} in {Repository}: {Reason}", entry.Number, context.Repository.FullName, reason);

        // T3: a push the queue did not make left the pull request on a head the ended check is not on. That head is offered
        // the button too (§0 O30), whichever step found the push.
        if (reason == "author-push")
            await OfferAsync(context, entry.Number, besides: entry.ExpectedHeadSha, ct);
    }

    /// <param name="offer">The pull request may be queued again: its check keeps the "Add to merge queue" button (§0 O30).</param>
    private async Task EndAsync(Context context, MergeQueueEntry entry, EMergeQueueEntryState state, string? message, CancellationToken ct, bool offer = false)
    {
        await LeaveHoldAsync(context, entry, ct);
        if (message is not null) entry.EvictionMessage = message;
        await AbandonRunAsync(context, entry, ct);
        Transition(entry, state, message ?? state.ToString());
        FinishCommand(entry, state, message);
        entry.FinishedAtUtc = Now;
        context.Document.Record(Outcome(entry));
        // #691 D41. A refused /queue never entered the queue (RefuseAsync), so it raises nothing: the command's reply says it.
        var pull = MergeQueuePullRequest.Of(entry, context.Repository);
        object ended = state == EMergeQueueEntryState.Merged
            ? new MergeQueueEntryMerged(pull, entry.MergeCommitSha, Utc(Now))
            : new MergeQueueEntryRemoved(pull, state.ToString().ToLowerInvariant(), state == EMergeQueueEntryState.Evicted ? entry.EvictionReason : null, entry.EvictionMessage, Utc(Now));
        await webhooks.PublishAsync(ended, context.Repository, $"{entry.Id}/{entry.Run}/ended", ct);

        var lane = context.Document.LaneFor(entry.BaseBranch);
        if (string.Equals(lane.Current, entry.Id.Value, StringComparison.OrdinalIgnoreCase)) lane.Current = null;
        lane.Waiting.Remove(entry.Id.Value);

        // D5: the queue branch goes once the run is over, under a lease on the commit we left there. Only a run that
        // dispatched ever pushed one (§0 D65), so a run that did not has nothing to delete.
        if (entry.QueueBranchSha is { } pushed)
            await outbox.EnqueueAsync(new MergeQueueStepMessage
            {
                EntryId = entry.Id.Value, Run = entry.Run, Generation = entry.Generation, Step = EMergeQueueStep.Cleanup,
                QueueBranch = entry.QueueBranch, ExpectedSha = pushed,
            }, null, ct);

        await PublishCheckAsync(context, entry, ct, offer);
        await BestEffortAsync(() => context.Queue.RemoveLabelAsync(context.Repository, entry.Number, entry.Config.Label, ct), "remove the label");
        await StartNextAsync(context, entry.BaseBranch, ct);
    }

    /// <summary>Starts the lane's next waiting entry when the lane is idle (D11), and refreshes the waiting positions.</summary>
    private async Task StartNextAsync(Context context, string baseBranch, CancellationToken ct)
    {
        var lane = context.Document.LaneFor(baseBranch);
        if (lane.Current is null && !lane.Paused)
        {
            while (lane.Waiting.Count > 0)
            {
                var id = lane.Waiting[0];
                lane.Waiting.RemoveAt(0);
                var next = await session.LoadAsync<MergeQueueEntry>(id, ct);
                if (next is null || next.State != EMergeQueueEntryState.Queued) continue;

                lane.Current = id;
                next.StartedAtUtc = Now;
                Transition(next, EMergeQueueEntryState.Preparing, "its turn");
                await ScheduleAsync(next, EMergeQueueStep.Start, null, ct);
                // A new run, in progress: the waiting one is completed (it carried "Remove from queue", §0 O32), and GitHub
                // does not reliably reopen a completed run.
                next.QueueCheckSha = null;
                next.QueueCheckId = null;
                await PublishCheckAsync(context, next, ct);
                break;
            }
        }

        foreach (var id in lane.Waiting.Take(10).ToList())
            if (await session.LoadAsync<MergeQueueEntry>(id, ct) is { State: EMergeQueueEntryState.Queued } waiting)
                await PublishCheckAsync(context, waiting, ct);
    }

    private async Task CleanupAsync(Context context, MergeQueueEntry entry, MergeQueueStepMessage step, CancellationToken ct)
    {
        if (!writer.IsConfigured || step.QueueBranch is null) return;
        // §0 D52: a later run of this pull request may have adopted the very commit this run left there (a queue-branch push
        // that finds its own commit there answers it); the branch is that run's now.
        if (!entry.State.IsTerminal() && string.Equals(entry.QueueBranchSha, step.ExpectedSha, StringComparison.OrdinalIgnoreCase))
        {
            logger.LogInformation("Merge queue: keeping {Branch} in {Repository}: run {Run} adopted it", step.QueueBranch, context.Repository.FullName, entry.Run);
            return;
        }
        // T9: a token of its own, like every writer job; the entry has ended, so a refusal only leaves the branch behind.
        // Not gated on the entry: it may already run again. The lease keeps a newer queue branch safe.
        WorkflowHookWriterJob<GitWriterDeleteResult> job;
        try
        {
            job = await hook.RunWriterJobAsync(Saga(context, entry), pullRequest: null, pushesWorkflowChanges: false,
                (access, credential) => writer.DeleteQueueBranchAsync(new GitWriterDeleteQueueBranchRequest(
                    context.Repository.Provider.ToCanonicalString(), context.Repository.GitHubId.ToString(CultureInfo.InvariantCulture),
                    access.CloneUrl, credential, step.QueueBranch, step.ExpectedSha), ct), ct);
        }
        catch (ForgeAccessDeniedException ex)
        {
            // Refused now, refused on every retry (an uninstalled App, a permission not accepted).
            logger.LogWarning(ex, "Merge queue: no credential to delete {Branch} in {Repository}", step.QueueBranch, context.Repository.FullName);
            return;
        }
        catch (GitWriterRefusedException ex)
        {
            // §0 D57: refused now, refused on every retry; the branch is left for a person (merge-queue.md §7.4).
            logger.LogWarning(ex, "Merge queue: the git writer refused to delete {Branch} in {Repository}", step.QueueBranch, context.Repository.FullName);
            return;
        }
        if (!job.Ran || job.Result is not { } result)
        {
            logger.LogWarning("Merge queue: no credential to delete {Branch} in {Repository}: {Reason}", step.QueueBranch, context.Repository.FullName, job.Refusal);
            return;
        }
        if (result.Outcome is GitWriterOutcomes.Busy or GitWriterOutcomes.Failed)
            throw new GitWriterUnavailableException($"The git writer answered delete with {result.Outcome}: {result.Detail}");
        logger.LogInformation("Merge queue: {Branch} in {Repository}: {Outcome}", step.QueueBranch, context.Repository.FullName, result.Outcome);
    }

    /// <summary>
    /// §0 D53: queues the cancellation of the regenerate run when the entry stops waiting for it for any reason but the
    /// run's own completion (a moved base, an eviction, a dequeue, a close, the timeout). Through the outbox, so the run is
    /// only cancelled when the state change that abandons it commits.
    /// </summary>
    private Task AbandonRunAsync(Context context, MergeQueueEntry entry, CancellationToken ct)
        // O36: every run of the entry that has not finished (one at a time while they run one after the other).
        => hook.AbandonAsync(Saga(context, entry), entry.Dispatches, ct);

    /// <summary>
    /// Cancels an abandoned regenerate run. Not gated on the entry, like <see cref="CleanupAsync"/>: the entry has moved on
    /// by design. A forge failure that may pass throws, so the messaging runtime retries the step; a refused permission is
    /// noted and dropped, since the entry no longer depends on the run.
    /// </summary>
    private async Task CancelRunAsync(Context context, MergeQueueEntry entry, MergeQueueStepMessage step, CancellationToken ct)
    {
        if (step.RunId is not { } runId) return;
        await hook.CancelAbandonedRunAsync(Saga(context, entry), RegeneratePurpose, runId, ct);
    }

    // ═══ Helpers ════════════════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// Runs one step body: a transient failure re-runs the same step later (bounded), a refused permission evicts with the
    /// acceptance link (O17).
    /// </summary>
    private async Task GuardedAsync(Context context, MergeQueueEntry entry, EMergeQueueStep retryStep, Func<Task> body, CancellationToken ct)
    {
        try
        {
            await body();
        }
        catch (ForgeAccessDeniedException ex)
        {
            var refused = $"The forge refused a call the queue needs{(ex.RequiredPermission is { } p ? $" (it asks for `{p}`)" : string.Empty)}: {ex.Message}";
            // §0 D95: when the App itself lacks the permission, the acceptance link would lead to nothing to accept.
            if (await AppLacksAsync(context, ex.RequiredPermission, ct) is { } lacking)
                await EvictAsync(context, entry, "app-permissions", $"{refused}\n\n{lacking}", ct: ct);
            else
                await EvictAsync(context, entry, "permission", refused, permissions: true, ct: ct);
        }
        catch (GitWriterRefusedException ex)
        {
            // §0 D57: the writer refuses the same request every time; retrying would only delay this answer.
            await EvictAsync(context, entry, "writer-refused",
                $"The queue's git writer refused the {ex.Job} request: `{ex.Field}` must be {ex.Rule}. Sending it again cannot change that, so the run ends here.", ct: ct);
        }
        catch (Exception ex) when (IsTransient(ex, ct))
        {
            entry.TransientFailures++;
            entry.LastError = ex.Message;
            // §0 D58: the first failure and MaxTransientRetries retries; the failure after the last retry evicts.
            if (entry.TransientFailures > MaxTransientRetries)
            {
                await EvictAsync(context, entry, "error",
                    $"The queue gave up after {entry.TransientFailures} failed attempts in a row (the first and {MaxTransientRetries} retries): {ex.Message}", ct: ct);
                return;
            }
            var delay = TimeSpan.FromSeconds(Math.Min(600, 15 * Math.Pow(2, entry.TransientFailures - 1)));
            logger.LogWarning(ex, "Merge queue: {Step} of {Entry} failed ({Failures}/{Max}); retrying in {Delay}", retryStep, entry.Id, entry.TransientFailures, MaxTransientRetries + 1, delay);
            await ScheduleAsync(entry, retryStep, delay, ct);
        }
    }

    private static bool IsTransient(Exception ex, CancellationToken ct) => WorkflowHook.IsTransient(ex, ct);

    /// <summary>Reads the pull request and ends the run when it is no longer the one that was queued. Null: ended.</summary>
    /// <param name="headJudgedByWriter">
    /// Publish only (§0 D52): a head the queue does not know is left to the writer, which recognises the commit an
    /// earlier attempt of the same publish pushed and answers "branch moved" for anything else.
    /// </param>
    private async Task<ForgePullRequest?> ReadPullRequestAsync(Context context, MergeQueueEntry entry, CancellationToken ct, bool headJudgedByWriter = false)
    {
        var pull = await context.Forge.GetPullRequestAsync(context.Repository, entry.Number, ct)
            ?? throw new ForgeRequestException($"Pull request #{entry.Number} of {context.Repository.FullName} could not be read.", null);
        if (!pull.IsOpen)
        {
            await EndAsync(context, entry, EMergeQueueEntryState.Dequeued, "The pull request was closed.", ct);
            return null;
        }
        if (!headJudgedByWriter && !string.Equals(pull.HeadSha, entry.ExpectedHeadSha, StringComparison.OrdinalIgnoreCase) && !entry.KnownShas.Contains(pull.HeadSha, StringComparer.OrdinalIgnoreCase))
        {
            await EvictAsync(context, entry, "author-push",
                $"The pull request's branch moved to `{Short(pull.HeadSha)}`, a commit the queue did not write. The queue merges only the commit that was queued: queue it again to merge the new one.", ct: ct);
            return null;
        }
        if (pull.BaseRef != entry.BaseBranch)
        {
            await EvictAsync(context, entry, "retargeted", $"The pull request now targets `{pull.BaseRef}` instead of `{entry.BaseBranch}`; queue it again.", ct: ct);
            return null;
        }
        return pull;
    }

    /// <summary>
    /// One writer job with its own access (T9, §0 D59): the base clone URL, where to push (O3: a fork's pull request pushes
    /// to the fork) and a token minted for this job alone, ended whatever the job answered or threw instead of living out
    /// its hour. Null: no token, and the entry was evicted with the forge's reason.
    /// </summary>
    /// <param name="pullRequest">The pull request whose branch the job pushes; null for a job on the queue branch only.</param>
    private async Task<T?> WriterJobAsync<T>(Context context, MergeQueueEntry entry, ForgePullRequest? pullRequest, bool pushesWorkflowChanges,
        Func<ForgeWriterAccess, SidecarCredential, Task<T>> job, CancellationToken ct) where T : class
    {
        var answer = await hook.RunWriterJobAsync(Saga(context, entry), pullRequest, pushesWorkflowChanges, job, ct);
        if (answer.Ran) return answer.Result;
        await EvictAsync(context, entry, "push-refused", answer.Refusal ?? "The forge gave no credential to push the rebased commit.", ct: ct);
        return null;
    }

    /// <summary>The workflow hook's view of one entry: its repository, its history, and its own step messages.</summary>
    private HookSaga Saga(Context context, MergeQueueEntry entry) => new(this, context, entry);

    private sealed class HookSaga(MergeQueueEngine engine, Context context, MergeQueueEntry entry) : IWorkflowHookSaga
    {
        public Repository Repository => context.Repository;

        public IForgeMergeQueue Forge => context.Queue;

        public void Note(string text) => entry.Note(engine.Now, text);

        public Task ScheduleAsync(EWorkflowHookStep step, TimeSpan? delay, long? runId, CancellationToken cancellationToken) => step switch
        {
            EWorkflowHookStep.PollRun => engine.ScheduleAsync(entry, EMergeQueueStep.PollRun, delay, cancellationToken),
            EWorkflowHookStep.Timeout => engine.ScheduleAsync(entry, EMergeQueueStep.Timeout, delay, cancellationToken),
            // §0 D53: not gated on the entry (CancelRunAsync), so it carries the run.
            EWorkflowHookStep.CancelRun => engine.outbox.EnqueueAsync(new MergeQueueStepMessage
            {
                EntryId = entry.Id.Value, Run = entry.Run, Generation = entry.Generation, Step = EMergeQueueStep.CancelRun, RunId = runId,
            }, null, cancellationToken),
            _ => throw new ArgumentOutOfRangeException(nameof(step), step, null),
        };
    }

    /// <summary>
    /// §0 D59, D71: whether a publish's token asks for the workflow permission. The published commit is the prepared one (a
    /// patch never touches <c>.github</c>, T4). A same-repository publish: when the pull request's own change touches
    /// <c>.github/workflows/**</c>, against the base (O21 A lets it through when nothing is dispatched); the base's workflow
    /// files are on the base branch already. A fork's publish never: GitHub evaluates the permission against the fork,
    /// where the base's installation holds none, and refuses a workflow file the fork has on no branch whatever the token
    /// asks for (§0 D69, measured live). Asking would only widen the token (T9). Before D69, a fork's asked when the base
    /// changed its workflows (<see cref="MergeQueueEntry.BaseChangedWorkflows"/>) or its own change touched them; such a
    /// refusal now ends the entry <see cref="ForkWorkflowUpdateNeeded"/>.
    /// </summary>
    private static bool PublishPushesWorkflowChanges(MergeQueueEntry entry)
        => !entry.IsFork && entry.WorkflowPaths.Any(MergeQueueWorkflowGuard.IsWorkflowFile);

    /// <summary>
    /// O22: whether <paramref name="role"/>, the enqueuer's as the forge reports it now, reaches the bypass role. Asked at
    /// enqueue (the approval floor), when a prepare decides the dispatch (a same-repository <c>.github/**</c> change) and
    /// right before the merge, like O9's role. The check gate, D12's workflow identity, T4's patch validation, T3's lease
    /// and pinning, O9's own <c>write</c> minimum and a fork's <c>.github/**</c> change that needs the dispatch (O25) are
    /// never bypassed.
    /// </summary>
    /// <summary>
    /// The enqueuer's role, read from the forge. The dependency updater's own enqueue (dependency-updates PRD R5) is the App
    /// acting under the repository's dependency policy: it counts as <see cref="EForgeRepositoryRole.Write"/>, the floor, and
    /// never reaches a bypass role. Only the app raises that source; no normaliser maps a forge event onto it.
    /// </summary>
    private Task<EForgeRepositoryRole> ActorRoleAsync(Context context, string actor, EMergeQueueCommandSource source, CancellationToken ct)
        => source is EMergeQueueCommandSource.DependencyUpdates or EMergeQueueCommandSource.Backports
            ? Task.FromResult(EForgeRepositoryRole.Write)
            : context.Queue.GetActorRoleAsync(context.Repository, actor, ct);

    private static bool Bypasses(EForgeRepositoryRole role, EMergeQueueBypassRole bypassRole) => bypassRole switch
    {
        EMergeQueueBypassRole.Maintain => role >= EForgeRepositoryRole.Maintain,
        EMergeQueueBypassRole.Admin => role >= EForgeRepositoryRole.Admin,
        _ => false,
    };

    private static string PullHeadRef(MergeQueueEntry entry) => $"refs/pull/{entry.Number.ToString(CultureInfo.InvariantCulture)}/head";

    private static string CommitTitle(MergeQueueEntry entry)
        => $"{(string.IsNullOrWhiteSpace(entry.Title) ? $"Pull request {entry.Number.ToString(CultureInfo.InvariantCulture)}" : entry.Title.Trim())} (#{entry.Number.ToString(CultureInfo.InvariantCulture)})";

    /// <summary>The squashed commit's message: the title, then the co-author trailers (§0 D60).</summary>
    private static string CommitMessage(MergeQueueEntry entry)
        => CommitBody(entry) is { } body ? $"{CommitTitle(entry)}\n\n{body}" : CommitTitle(entry);

    /// <summary>The merge's <c>commit_message</c>: the trailers (<c>Backport-of:</c>, then the co-authors), or nothing (§0 D60, #693 D5).</summary>
    internal static string? CommitBody(MergeQueueEntry entry)
    {
        var trailers = new List<string>();
        if (entry.BackportOf is { } original) trailers.Add($"Backport-of: #{original.ToString(CultureInfo.InvariantCulture)}");
        if (entry.CoAuthors is { } coAuthors) trailers.AddRange(coAuthors);
        return trailers.Count > 0 ? string.Join('\n', trailers) : null;
    }

    /// <summary>
    /// #693 D5: the original of a backport. The app's own marker counts anywhere; a hand-made backport's "Backport of #N"
    /// body or <c>backport/N-…</c> head only on a branch other than the default one, where a backport can land.
    /// </summary>
    internal static int? BackportOf(ForgePullRequest pull, Repository repository)
        => PackageVersioning.BackportProvenance.FromMarker(pull.Body, repository.FullName)
           ?? (repository.DefaultBranch is { } main && pull.BaseRef != main ? PackageVersioning.BackportProvenance.FromText(pull.Body, pull.HeadRef) : null);

    /// <summary>The most co-authors one squashed commit credits (§0 D60). GitHub lists 250 commits at most, but a single
    /// commit message may credit any number, and the message must stay within the writer's limit.</summary>
    internal const int MaxCoAuthors = 100;

    /// <summary>
    /// §0 D60: the <c>Co-authored-by:</c> trailers of the squashed commit. Credited are the authors of the pull request's
    /// commits, and the people those commits credit in <c>Co-authored-by:</c> trailers of their own, as GitHub's squash
    /// does by keeping every commit message. That also carries the credits over when a pull request whose branch already
    /// holds the queue's squash is queued again. Each is credited once, by email, in commit order. Excluded are the author
    /// (GitHub credits them as the commit's author), bots, the queue itself, and any identity the git writer would refuse.
    /// </summary>
    internal static IReadOnlyList<string> CoAuthorTrailers(IReadOnlyList<ForgePullRequestCommit> commits, string? authorLogin, string queueEmail)
    {
        // The author's addresses: those of the commits GitHub attributes to them, and GitHub's noreply forms of the login.
        var authorEmails = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (authorLogin is not null)
        {
            authorEmails.Add($"{authorLogin}@users.noreply.github.com");
            foreach (var commit in commits)
                if (string.Equals(commit.AuthorLogin, authorLogin, StringComparison.OrdinalIgnoreCase) && commit.AuthorEmail is { } email)
                    authorEmails.Add(email.Trim());
        }
        bool IsAuthor(string? login, string email)
            => authorLogin is not null && (string.Equals(login, authorLogin, StringComparison.OrdinalIgnoreCase) || authorEmails.Contains(email)
                || email.EndsWith($"+{authorLogin}@users.noreply.github.com", StringComparison.OrdinalIgnoreCase));
        static bool IsBot(string? login, string name, string email)
            => (login?.EndsWith("[bot]", StringComparison.OrdinalIgnoreCase) ?? false)
               || name.Contains("[bot]", StringComparison.OrdinalIgnoreCase) || email.Contains("[bot]", StringComparison.OrdinalIgnoreCase);

        var credited = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { queueEmail };
        var trailers = new List<string>();
        void Credit(string? name, string? email, string? login, bool isBot)
        {
            name = name?.Trim();
            email = email?.Trim();
            if (trailers.Count >= MaxCoAuthors || isBot || !MergeQueueWireRules.IsIdentity(name, email)
                || IsBot(login, name!, email!) || IsAuthor(login, email!) || !credited.Add(email!))
                return;
            trailers.Add($"Co-authored-by: {name} <{email}>");
        }

        foreach (var commit in commits)
        {
            Credit(commit.AuthorName, commit.AuthorEmail, commit.AuthorLogin, commit.AuthorIsBot);
            foreach (Match trailer in CoAuthoredBy().Matches(commit.Message))
                Credit(trailer.Groups["name"].Value, trailer.Groups["email"].Value, null, false);
        }
        return trailers;
    }

    /// <summary>A <c>Co-authored-by: Name &lt;email&gt;</c> line, as GitHub reads it in a commit message.</summary>
    [GeneratedRegex(@"^co-authored-by:[ \t]*(?<name>[^<>\r\n]+?)[ \t]*<(?<email>[^<>\s]+)>[ \t]*\r?$", RegexOptions.IgnoreCase | RegexOptions.Multiline | RegexOptions.CultureInvariant)]
    private static partial Regex CoAuthoredBy();

    /// <summary>The ended run as the repository page lists it (M6, §0 D55).</summary>
    private static MergeQueueOutcome Outcome(MergeQueueEntry entry) => new()
    {
        Number = entry.Number,
        Title = entry.Title,
        BaseBranch = entry.BaseBranch,
        Run = entry.Run,
        State = entry.State,
        Reason = entry.State == EMergeQueueEntryState.Merged ? null : entry.EvictionReason,
        Message = entry.EvictionMessage is { Length: > MergeQueueOutcome.MaxMessageLength } text
            ? text[..(MergeQueueOutcome.MaxMessageLength - 1)] + "…"
            : entry.EvictionMessage,
        EnqueuedBy = entry.EnqueuedBy,
        MergeCommitSha = entry.MergeCommitSha,
        FinishedAtUtc = entry.FinishedAtUtc ?? entry.StateChangedAtUtc,
    };

    private static void Remember(MergeQueueEntry entry, string sha)
    {
        if (!entry.KnownShas.Contains(sha, StringComparer.OrdinalIgnoreCase)) entry.KnownShas.Add(sha);
    }

    private void Transition(MergeQueueEntry entry, EMergeQueueEntryState state, string why)
    {
        entry.State = state;
        entry.Generation++;
        entry.TransientFailures = 0;
        entry.Polls = 0;
        entry.StateChangedAtUtc = Now;
        entry.Note(Now, why);
        // #660 G11: into the run's log too, which keeps the whole run where the history keeps its last steps.
        logger.LogInformation("Merge queue: #{Number} run {Run} is {State}: {Why}", entry.Number, entry.Run, state, why);
    }

    // ═══ Command outcomes and run logs (#660) ═══════════════════════════════════════════════════════

    /// <summary>The key of a run's log: one per pull request and run, so a later run never appends to an earlier one's.</summary>
    internal static string RunLogKey(Repository repository, MergeQueueEntry entry)
        => $"merge-queue/{repository.Provider.ToCanonicalString()}/{repository.GitHubId.ToString(CultureInfo.InvariantCulture)}/"
            + $"{entry.Number.ToString(CultureInfo.InvariantCulture)}/{entry.Run.ToString(CultureInfo.InvariantCulture)}";

    /// <summary>A scope on the run's log, for a handler that works on <paramref name="entry"/>; null for a run without one.</summary>
    private ILoggerScope? OpenRunLog(MergeQueueEntry? entry)
        => entry?.LogId is { } logId && logId.StartsWith(LogIds.Prefix, StringComparison.OrdinalIgnoreCase)
            ? commands.OpenLog(null, logId[LogIds.Prefix.Length..], entry.Repository)
            : null;

    /// <summary>Saves, then tells the commands what became of them (G3): never before the state they report is stored.</summary>
    private async Task SaveAsync(CancellationToken ct)
    {
        await session.SaveChangesAsync(ct);
        var told = afterSave.ToList();
        afterSave.Clear();
        foreach (var tell in told)
            await tell(ct);
    }

    /// <summary>
    /// The end of a run reaches the <c>/queue</c> comment that started it (G3): 🎉 merged, 👎 evicted; a run that was
    /// dequeued or closed ends the record with no new reaction. Only that run's: a later run never ends an older command.
    /// </summary>
    private void FinishCommand(MergeQueueEntry entry, EMergeQueueEntryState state, string? message)
    {
        if (entry.CommandInvocation is not { } invocation) return;
        var run = entry.Run.ToString(CultureInfo.InvariantCulture);
        var text = message ?? (state == EMergeQueueEntryState.Merged ? $"Merged{(entry.MergeCommitSha is { } sha ? $" as {sha}" : "")}." : state.ToString());
        afterSave.Add(token => state switch
        {
            EMergeQueueEntryState.Merged => commands.FinishStartedAsync(invocation, r => r.MergeQueueRun == run, ECommandOutcome.Done, text, token),
            EMergeQueueEntryState.Dequeued => commands.FinishStartedAsync(invocation, r => r.MergeQueueRun == run, ECommandOutcome.NoChange, text, token, react: false),
            _ => commands.FinishStartedAsync(invocation, r => r.MergeQueueRun == run, ECommandOutcome.Failed, text, token),
        });
    }

    /// <summary>
    /// The queue's own check reads are a source of the names its exclusion lists pick from (merge-queue PRD §11, D108 (b)).
    /// Raised through the outbox with whatever this step saves, and only for names new to the repository or a day stale,
    /// so a poll every two minutes writes nothing once the names are known. The repository itself is never written here.
    /// </summary>
    private async Task RecordReportedChecksAsync(Context context, IEnumerable<ForgeCheck> reported, CancellationToken ct)
    {
        var repository = context.Repository;
        foreach (var due in ForgeCheck.Due(repository.KnownChecks, reported, Now))
            await outbox.EnqueueAsync(
                new ForgeWebhookMessage<CheckReported>(repository.Provider,
                    new CheckReported(repository.Id.Value, due.Name, due.Kind, due.AppSlug, due.OnPullRequest, due.AppId)),
                cancellationToken: ct);
    }

    private Task ScheduleAsync(MergeQueueEntry entry, EMergeQueueStep step, TimeSpan? delay, CancellationToken ct)
        => outbox.EnqueueAsync(new MergeQueueStepMessage
        {
            EntryId = entry.Id.Value,
            Run = entry.Run,
            Generation = entry.Generation,
            Step = step,
        }, delay is { } wait ? new BroadcastOptions { Delay = wait } : null, ct);

    /// <param name="create">Store a new queue document when the repository has none (an enqueue).</param>
    /// <param name="orUnsaved">Without one, work on a new queue document that is never stored (the offer, which writes none).</param>
    private async Task<Context?> LoadContextAsync(string repositoryId, bool create, CancellationToken ct, bool orUnsaved = false)
    {
        var repository = await session.LoadAsync<Repository>(repositoryId, ct);
        if (repository?.Id is null) return null;
        var queue = forgeQueues.FirstOrDefault(q => q.Provider == repository.Provider);
        if (queue is null)
        {
            logger.LogDebug("Merge queue: {Provider} has no merge queue support ({Repository})", repository.Provider, repository.FullName);
            return null;
        }

        var id = QueueDocument.DocumentId(repository.Id.Value);
        var document = await session.LoadAsync<QueueDocument>(id, ct);
        if (document is null)
        {
            if (!create && !orUnsaved) return null;
            document = new QueueDocument { Id = Id<QueueDocument>.FromTrusted(id), Repository = repository.Id.Value };
            if (create) await session.StoreAsync(document, id, ct);
        }
        var account = repository.Account is null ? null : await session.LoadAsync<Account>(repository.Account, ct);
        return new Context(repository, account, forges.For(repository), queue, document);
    }

    private async Task<MergeQueueEntry?> LoadActiveAsync(string repositoryId, int number, CancellationToken ct)
        => await session.LoadAsync<MergeQueueEntry>(MergeQueueEntry.DocumentId(repositoryId, number), ct) is { } entry && !entry.State.IsTerminal() ? Upgraded(entry) : null;

    /// <summary>O36: a document from before the multi-workflow dispatch keeps its one run in the legacy fields.</summary>
    private static MergeQueueEntry Upgraded(MergeQueueEntry entry)
    {
        entry.UpgradeLegacyDispatch();
        return entry;
    }

    private async Task<IReadOnlyList<MergeQueueEntry>> LoadCurrentEntriesAsync(Context context, CancellationToken ct)
    {
        var ids = context.Document.Lanes.Select(l => l.Current).OfType<string>().ToList();
        if (ids.Count == 0) return [];
        var loaded = await session.LoadAsync<MergeQueueEntry>(ids, ct);
        return [.. loaded.Values.OfType<MergeQueueEntry>().Where(e => !e.State.IsTerminal()).Select(Upgraded)];
    }

    /// <summary>Creates or updates the queue's check run on the head the pull request should have now. Never throws.</summary>
    /// <param name="offer">A run that ended without merging leaves the "Add to merge queue" button on its check (§0 O30).</param>
    private async Task PublishCheckAsync(Context context, MergeQueueEntry entry, CancellationToken ct, bool offer = false)
    {
        var sha = entry.ExpectedHeadSha;
        if (string.IsNullOrEmpty(sha)) return;
        var position = context.Document.Lanes.FirstOrDefault(l => l.BaseBranch == entry.BaseBranch)?.PositionOf(entry.Id.Value);
        var check = MergeQueueCheckRenderer.Render(entry, position, DetailsUrl(context.Repository), offer: offer, buttons: HasCheckButtons(context));
        var existing = string.Equals(entry.QueueCheckSha, sha, StringComparison.OrdinalIgnoreCase) ? entry.QueueCheckId : null;
        // §0 D92: the run moved to a new head (the queue's own publish). Its run on the commit left behind is completed first,
        // or it stays in progress there for good, on a commit a squash-merged pull request keeps listing. That run is always
        // one still going: an ended run's check (an eviction's red one too) is its last publish, and a new run starts with no
        // id (BeginRun), so a verdict is never overwritten.
        if (existing is null && entry.QueueCheckId is { } leftId && entry.QueueCheckSha is { Length: > 0 } leftSha)
            await SupersedeAsync(context, entry.Number, leftSha, leftId, sha, ct);
        try
        {
            entry.QueueCheckId = await context.Queue.PublishQueueCheckAsync(context.Repository, sha, check, existing, ct);
            entry.QueueCheckSha = sha;
            if (existing != entry.QueueCheckId)
                await RecordLatestCheckAsync(context, entry.Number, sha, entry.QueueCheckId.Value, ct);
        }
        catch (Exception ex) when (ex is ForgeAccessDeniedException || IsTransient(ex, ct))
        {
            logger.LogWarning(ex, "Merge queue: could not publish the check run for #{Number} in {Repository}", entry.Number, context.Repository.FullName);
        }
    }

    /// <summary>
    /// Completes the check run a head move left on <paramref name="leftSha"/>, through its own id: neutral, "Superseded:
    /// continued on …", no button (§0 D92). Never throws: the run on the new head goes up whatever happens here.
    /// </summary>
    private async Task SupersedeAsync(Context context, int number, string leftSha, long leftId, string newSha, CancellationToken ct)
    {
        try
        {
            await context.Queue.PublishQueueCheckAsync(context.Repository, leftSha,
                MergeQueueCheckRenderer.RenderSuperseded(number, newSha, DetailsUrl(context.Repository)), leftId, ct);
        }
        catch (Exception ex) when (ex is ForgeAccessDeniedException || IsTransient(ex, ct))
        {
            logger.LogWarning(ex, "Merge queue: could not complete the check run left on {Sha} for #{Number} in {Repository}",
                Short(leftSha), number, context.Repository.FullName);
        }
    }

    /// <summary>
    /// Points the pull request's <see cref="MergeQueueLatestCheck"/> at a check run the saga just started, for the coverage
    /// comment's link (§0 O32, D89). Saved with the handler's other changes.
    /// </summary>
    private async Task RecordLatestCheckAsync(Context context, int number, string sha, long checkRunId, CancellationToken ct)
    {
        var id = MergeQueueLatestCheck.DocumentId(context.Repository.Id.Value, number);
        var latest = await session.LoadAsync<MergeQueueLatestCheck>(id, ct);
        if (latest is null)
        {
            latest = new MergeQueueLatestCheck { Id = Id<MergeQueueLatestCheck>.FromTrusted(id), Repository = context.Repository.Id.Value, Number = number };
            await session.StoreAsync(latest, id, ct);
        }
        latest.Sha = sha;
        latest.CheckRunId = checkRunId;
        latest.UpdatedAtUtc = Now;
    }

    private async Task BestEffortAsync(Func<Task> action, string what)
    {
        try
        {
            await action();
        }
        catch (Exception ex) when (ex is ForgeAccessDeniedException or ForgeRequestException or HttpRequestException)
        {
            logger.LogWarning(ex, "Merge queue: could not {What}", what);
        }
    }

    /// <summary>
    /// O17: the installation's "accept the new permissions" page, when the forge can name it and something there waits for
    /// acceptance (§0 D96). With nothing pending the link led to a page with nothing to accept (live, 2026-10-15).
    /// </summary>
    private async Task<string?> PermissionsUrlAsync(Context context, CancellationToken ct)
        => PermissionSource(context) is { } source && await PendingAsync(context, source, ct) is { Pending.Count: > 0 } pending
            ? pending.HtmlUrl
            : null;

    private IForgeInstallationPermissions? PermissionSource(Context context)
        => permissionSources.FirstOrDefault(p => p.Provider == context.Repository.Provider);

    /// <summary>The installation's pending permissions, or null; a failure never stops the queue.</summary>
    private async Task<PendingInstallationPermissions?> PendingAsync(Context context, IForgeInstallationPermissions source, CancellationToken ct)
    {
        if (context.Account is null) return null;
        try
        {
            return await source.GetPendingAsync(context.Account, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Merge queue: could not read the pending permissions of {Account}", context.Account.Login);
            return null;
        }
    }

    /// <summary>What the App itself lacks of <paramref name="needs"/> (§0 D95), or null; fails open.</summary>
    private async Task<ForgeAppGaps?> AppGapsAsync(IForgeInstallationPermissions source, EMergeQueueAppNeed needs, CancellationToken ct)
    {
        try
        {
            return await source.GetAppGapsAsync(needs, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Merge queue: could not read what the App declares");
            return null;
        }
    }

    /// <summary>
    /// After a 403 (§0 D95): the words for when the permission the forge asked for is one the App itself does not
    /// request, so the acceptance link would lead nowhere. Null when that is not so, or cannot be told.
    /// </summary>
    private async Task<string?> AppLacksAsync(Context context, string? requiredPermission, CancellationToken ct)
    {
        if (requiredPermission is null || PermissionSource(context) is not { } source) return null;
        // GitHub's X-Accepted-GitHub-Permissions: "actions=write", several joined by commas (or semicolons).
        var asked = requiredPermission
            .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(p => p.Split('=')[0].Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        const EMergeQueueAppNeed everything = EMergeQueueAppNeed.Core | EMergeQueueAppNeed.Dispatch | EMergeQueueAppNeed.RerunActions | EMergeQueueAppNeed.Workflows | EMergeQueueAppNeed.CloseIssues;
        if (await AppGapsAsync(source, everything, ct) is not { } gaps) return null;
        var lacking = gaps.MissingPermissions.Where(p => asked.Contains(p.Name)).ToList();
        return lacking.Count == 0
            ? null
            : $"The App itself does not request {Permissions(lacking)}, so accepting permissions on the installation cannot fix this: "
                + $"the App's owner adds it under Permissions & events on {SettingsLink(gaps.SettingsUrl)}, then each installation accepts it.";
    }

    /// <summary>The repository page, where "Details" on the check run leads; null unless the base URL is https.</summary>
    private string? DetailsUrl(Repository repository)
        => HttpsBaseUrl() is { } baseUrl
            ? $"{baseUrl}/{repository.Provider.ToCanonicalString()}/r/{Uri.EscapeDataString(repository.OwnerLogin)}/{Uri.EscapeDataString(repository.Name)}"
            : null;

    /// <summary>The in-app setup guide (O13), linked from the "Not queued" check; null unless the base URL is https.</summary>
    private string? SetupUrl() => HttpsBaseUrl() is { } baseUrl ? $"{baseUrl}/merge-queue/setup" : null;

    /// <summary><c>Coverage:BaseUrl</c> without its trailing slash, or null unless it is an absolute https URL.</summary>
    private string? HttpsBaseUrl()
    {
        var baseUrl = configuration["Coverage:BaseUrl"];
        if (baseUrl is null || !Uri.TryCreate(baseUrl, UriKind.Absolute, out var root) || root.Scheme != Uri.UriSchemeHttps) return null;
        return baseUrl.TrimEnd('/');
    }

    /// <summary>The forge shows buttons on the queue's check and reports clicks back (§0 O30).</summary>
    private static bool HasCheckButtons(Context context) => context.Forge.Capabilities.Contains(EForgeCapability.CheckButtons);

    private static string Short(string? sha) => sha is { Length: > 12 } ? sha[..12] : sha ?? "?";
}

/// <summary>The git writer was busy or failed in a way a later attempt may not; the saga retries the step.</summary>
public sealed class GitWriterUnavailableException(string message) : Exception(message);

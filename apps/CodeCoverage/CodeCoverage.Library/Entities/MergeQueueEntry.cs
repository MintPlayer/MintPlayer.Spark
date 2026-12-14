using MintPlayer.Spark.Abstractions;
using CodeCoverage.LookupReferences;

namespace CodeCoverage.Entities;

/// <summary>
/// One pull request's run through the merge queue (merge-queue PRD §5.1, §5.5, O20): the saga's state.
/// </summary>
/// <remarks>
/// <para>
/// <b>One document per pull request</b>, <c>MergeQueueEntries/{provider}/{repositoryId}/{number}</c>, reused when the
/// pull request is queued again: a webhook can then find it by a point load, and a replayed <c>/queue</c> lands on the
/// same document instead of creating a second entry. <see cref="Run"/> counts the attempts.
/// </para>
/// <para>
/// <b>Idempotency.</b> Every step message carries the <see cref="Run"/> and <see cref="Generation"/> it was scheduled
/// for, and every state change increments <see cref="Generation"/>, so a step that arrives late, twice or after the
/// entry moved on is a no-op. Signals (webhooks) are evaluated against the current state, so a replay finds nothing to
/// do.
/// </para>
/// </remarks>
[IdKind(SparkIdKind.Natural)]
public partial class MergeQueueEntry
{
    public Id<MergeQueueEntry> Id { get; set; }

    /// <summary>The repository document id.</summary>
    public string Repository { get; set; } = string.Empty;

    /// <summary>The base branch, which names the lane.</summary>
    public string BaseBranch { get; set; } = string.Empty;

    public int Number { get; set; }

    /// <summary>1 for the first time this pull request was queued, then one more per re-queue.</summary>
    public int Run { get; set; }

    public EMergeQueueEntryState State { get; set; }

    /// <summary>Incremented on every state change; a step scheduled for an older generation is ignored.</summary>
    public int Generation { get; set; }

    // ── The authorisation (O9, O10, T3) ─────────────────────────────────────────────────────────────

    /// <summary>The head the actor authorised, pinned at enqueue. Prepare fetches exactly this commit (T3).</summary>
    public string PinnedHeadSha { get; set; } = string.Empty;

    /// <summary>The forge login that queued it: the signed webhook's sender or the signed-in user's linked login (T1).</summary>
    public string EnqueuedBy { get; set; } = string.Empty;

    public EMergeQueueCommandSource EnqueuedVia { get; set; }

    /// <summary>The pull request's head branch name (in the fork for a fork's pull request).</summary>
    public string HeadBranch { get; set; } = string.Empty;

    public bool IsFork { get; set; }

    public string? AuthorLogin { get; set; }

    public string? Title { get; set; }

    /// <summary>
    /// The <c>Co-authored-by:</c> trailers of the squashed commit and of the merge (§0 D60), read once when the run starts,
    /// while the pull request's branch still holds its own commits. Null until then.
    /// </summary>
    public List<string>? CoAuthors { get; set; }

    /// <summary>
    /// #693 D5: the pull request this one backports, read with <see cref="CoAuthors"/>; written into the squash as a
    /// <c>Backport-of: #n</c> trailer, so the changelog lists the change once across the lines. Null for any other.
    /// </summary>
    public int? BackportOf { get; set; }

    /// <summary>What the pull request's branch should hold now: the pinned head, then each commit the queue published.</summary>
    public string ExpectedHeadSha { get; set; } = string.Empty;

    /// <summary>
    /// Every commit this run put on the pull request's branch or the queue branch, plus the pinned head (§5.5). A push
    /// whose new head is not one of these is an author push, and evicts (T3).
    /// </summary>
    public List<string> KnownShas { get; set; } = [];

    // ── The steps ────────────────────────────────────────────────────────────────────────────────────

    /// <summary>The base branch's head this attempt was built on.</summary>
    public string? BaseSha { get; set; }

    /// <summary>The squashed, rebased commit the prepare built (§5.1 step 1). The writer pushes it nowhere until a dispatch
    /// needs it on the queue branch (§0 D65); the publish rebuilds it.</summary>
    public string? PreparedSha { get; set; }

    /// <summary>
    /// The commit this run pushed to the queue branch, or null while the queue believes the branch does not exist (§0 D65).
    /// Set only by the queue-branch push before a dispatch, so a run that never dispatches never creates the branch, and
    /// the cleanup deletes only a branch that was pushed, under a lease on this commit (D5).
    /// </summary>
    public string? QueueBranchSha { get; set; }

    /// <summary>The paths the resolver took from the base side; non-empty means regeneration is due.</summary>
    public List<string> ResolvedPaths { get; set; } = [];

    /// <summary>
    /// The prepared commit's <c>.github/workflows</c> differs from the pinned head's, as the prepare saw it (§0 D59, D67):
    /// the base changed workflow files since the head, which a fork's branch lacks. GitHub refuses an App's write of such
    /// a file into a fork whatever the token asks for (§0 D69), so this no longer decides a token; it says which side
    /// brought the workflow files when GitHub refuses such a publish (<c>fork-workflow-update-needed</c>, §0 D71).
    /// </summary>
    public bool BaseChangedWorkflows { get; set; }

    /// <summary>
    /// The <c>.github/**</c> paths where the prepared commit differs from its base (the pull request's own change, or one
    /// a rename on the base carries there), as the prepare reported them, or, for a <see cref="DirectMerge"/>, as the
    /// forge's comparison of the base with the head lists them (#714 D3). Allowed only when nothing is dispatched, or
    /// through O22's bypass role for a same-repository pull request (§0 D63, O25).
    /// </summary>
    public List<string> WorkflowPaths { get; set; } = [];

    /// <summary>
    /// The regenerate workflow was dispatched with a <c>.github/**</c> change because the enqueuer had the bypass role
    /// (O22). Re-checked before the merge: if the role no longer reaches it, the entry is evicted.
    /// </summary>
    public bool WorkflowGuardBypassed { get; set; }

    /// <summary>How the writer resolved each path of <see cref="ResolvedPaths"/> (merge-queue PRD §10.6); null when the
    /// writer did not say (an older writer), which counts as "every resolved path regenerates".</summary>
    public List<MergeQueueResolution>? Resolutions { get; set; }

    /// <summary>The writer's resolver and git version at the prepare (O35 #4). A later job that rebuilds another commit
    /// under another version restarts the entry instead of evicting it <c>prepared-differs</c>.</summary>
    public string? ResolverVersion { get; set; }

    /// <summary>The regenerate workflows this run dispatches, one after the other on the same queue commit, in ordinal order
    /// (O36). Empty: nothing to regenerate.</summary>
    public List<string> RegenerateWorkflows { get; set; } = [];

    /// <summary>
    /// For a fork's pull request: the <see cref="RegenerateWorkflows"/> that declare the <c>fork</c> input, which their
    /// dispatch sets to <c>true</c> so the jobs only same-repository pull requests may run are skipped. Read with the fork
    /// precondition, before the first dispatch (owner, 2026-11-07).
    /// </summary>
    public List<string> ForkInputWorkflows { get; set; } = [];

    /// <summary>The regenerate runs dispatched so far, in <see cref="RegenerateWorkflows"/>' order (D14, O36).</summary>
    public List<MergeQueueDispatch> Dispatches { get; set; } = [];

    /// <summary>Before O36: the one regenerate run. Read from older documents only; <see cref="UpgradeLegacyDispatch"/>
    /// moves it into <see cref="Dispatches"/>.</summary>
    public long? DispatchRunId { get; set; }

    /// <summary>Before O36; see <see cref="DispatchRunId"/>.</summary>
    public string? DispatchRunUrl { get; set; }

    /// <summary>Before O36; see <see cref="DispatchRunId"/>.</summary>
    public bool DispatchRunFinished { get; set; }

    /// <summary>The run the entry waits for now: the last one dispatched, while it has not finished.</summary>
    public MergeQueueDispatch? PendingDispatch() => Dispatches.Count > 0 && !Dispatches[^1].Finished ? Dispatches[^1] : null;

    /// <summary>
    /// A document written before O36 kept its one regenerate run in <see cref="DispatchRunId"/>, <see cref="DispatchRunUrl"/>
    /// and <see cref="DispatchRunFinished"/>: it becomes the first <see cref="Dispatches"/> element, for
    /// <see cref="MergeQueueConfigSnapshot.PostRebaseActionName"/>, and an entry that planned no workflows yet plans that
    /// one. Idempotent; the engine calls it on every entry it loads.
    /// </summary>
    public void UpgradeLegacyDispatch()
    {
        if (DispatchRunId is { } runId && Dispatches.Count == 0)
            Dispatches.Add(new MergeQueueDispatch { Workflow = Config.PostRebaseActionName ?? string.Empty, RunId = runId, RunUrl = DispatchRunUrl, Finished = DispatchRunFinished });
        if (Dispatches.Count > 0 && RegenerateWorkflows.Count == 0)
            RegenerateWorkflows = [.. Dispatches.Select(d => d.Workflow).Distinct(StringComparer.Ordinal)];
        DispatchRunId = null;
        DispatchRunUrl = null;
        DispatchRunFinished = false;
    }

    /// <summary>The commit whose checks the queue waits for and that it merges.</summary>
    public string? FinalSha { get; set; }

    /// <summary>The <see cref="FinalSha"/> whose backports were tried (segment G), so a commit is tried and commented on once.</summary>
    public string? TrialPickedSha { get; set; }

    // ── A held backport's attention (release lines recovery plan, segment F) ─────────────────────────

    /// <summary>When the current hold began; null while the entry is not held.</summary>
    public DateTime? HeldSinceUtc { get; set; }

    /// <summary>The reminders sent for the current hold: the first one asks again, the second asks the code owners (Q8).</summary>
    public int HeldReminders { get; set; }

    /// <summary>The heads of the pull requests behind this one that got a "Line blocked by #N" check, to clear when it ends.</summary>
    public List<string> BlockedHeads { get; set; } = [];

    /// <summary>
    /// Whether <see cref="FinalSha"/> is the pinned head itself (O20 case 1: it already contains the latest base), so
    /// nothing was published.
    /// </summary>
    public bool DirectMerge { get; set; }

    /// <summary>Checks a ruleset requires on the base branch (never excluded, O12).</summary>
    public List<string> RequiredChecks { get; set; } = [];

    /// <summary>O12's expected minimum: the checks that reported on the head pinned at enqueue (D45).</summary>
    public List<string> ExpectedChecks { get; set; } = [];

    /// <summary>
    /// The App slug of each <see cref="ExpectedChecks"/> name that was a check run, read with it at enqueue (#714 Dec9). A
    /// commit status, or a run whose App the forge did not name, has no entry. Only a GitHub Actions run may be dropped as
    /// stale once the base changed its workflows (<see cref="DroppedExpectedChecks"/>); a status or another App's run is
    /// always waited for. Kept apart from <see cref="ExpectedChecks"/> so that list's stored shape does not change.
    /// </summary>
    public Dictionary<string, string> ExpectedCheckApps { get; set; } = [];

    /// <summary>
    /// The expected names this run stopped waiting for, because the base's workflow change removed them (#714 Dec9, S3's
    /// rule). Shown on the check run.
    /// </summary>
    public List<string> DroppedExpectedChecks { get; set; } = [];

    /// <summary>
    /// Since when the gate has been stuck on <see cref="FinalSha"/>: nothing pending, no suite running, and a required or
    /// expected name that never reported (#714 C1). Null while it is not. Held for a poll interval, it is the stuck state
    /// that drops a stale expected name, comments once and records drift (Dec8, Dec9, Dec5).
    /// </summary>
    public DateTime? StuckSinceUtc { get; set; }

    /// <summary>The names the gate is stuck on, each with the rule that requires it; empty while it is not stuck (#714 C3).</summary>
    public List<MergeQueueMissingCheck> StuckChecks { get; set; } = [];

    /// <summary>This run posted its one "checks that never reported" comment (#714 Dec8).</summary>
    public bool StuckCommented { get; set; }

    /// <summary>Failed checks re-run so far (D9).</summary>
    public int CheckRetries { get; set; }

    /// <summary>The forge's merge request id (D13, D17).</summary>
    public string? MergeRequestId { get; set; }

    /// <summary>
    /// <see cref="MergeRequestId"/> was pending before the queue asked, so it may be another App's or a person's (#726):
    /// when it fails, the queue makes its own request instead of evicting.
    /// </summary>
    public bool FollowsPendingRequest { get; set; }

    public string? MergeCommitSha { get; set; }

    /// <summary>"Head branch was modified" retries spent (D17: one).</summary>
    public int HeadModifiedRetries { get; set; }

    /// <summary>Times this run went back to prepare (base moved, queue branch out of step); bounded.</summary>
    public int PrepareAttempts { get; set; }

    /// <summary>Consecutive transient failures of the current step (forge 5xx, writer busy); reset on every state change.</summary>
    public int TransientFailures { get; set; }

    public string? LastError { get; set; }

    /// <summary>Polls of the current wait so far; reset on every state change.</summary>
    public int Polls { get; set; }

    // ── The outcome ──────────────────────────────────────────────────────────────────────────────────

    /// <summary>A stable code: <c>conflict</c>, <c>author-push</c>, <c>checks-failed</c>, …</summary>
    public string? EvictionReason { get; set; }

    /// <summary>What the check run and the comment say.</summary>
    public string? EvictionMessage { get; set; }

    public List<string> EvictionPaths { get; set; } = [];

    /// <summary>The installation's "accept the new permissions" page, when a call failed for lack of one (O17).</summary>
    public string? PermissionsUrl { get; set; }

    // ── What the queue ran under ─────────────────────────────────────────────────────────────────────

    /// <summary>The effective configuration, read at enqueue, each value with its source (O15).</summary>
    public MergeQueueConfigSnapshot Config { get; set; } = new();

    /// <summary>Things that will not stop the queue but that the owner should change (O18).</summary>
    public List<string> Warnings { get; set; } = [];

    /// <summary>The commit the queue's own check run is on, and its id there.</summary>
    public string? QueueCheckSha { get; set; }

    public long? QueueCheckId { get; set; }

    // ── Time ─────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// When this run was queued. Also the author and committer date of every commit the run writes (§0 D65), to the whole
    /// second: the writer rebuilds the prepared commit from the request, so the date must not change within a run.
    /// </summary>
    public DateTime EnqueuedAtUtc { get; set; }

    public DateTime? StartedAtUtc { get; set; }

    public DateTime StateChangedAtUtc { get; set; }

    public DateTime? FinishedAtUtc { get; set; }

    // ── Command and log (#660) ───────────────────────────────────────────────────────────────────────

    /// <summary>The <c>/queue</c> comment's <see cref="CommandInvocation"/> that started this run; the run's end reacts on it (G3).</summary>
    public string? CommandInvocation { get; set; }

    /// <summary>This run's log (G11): every step and signal of the run appends to it, whatever queued it.</summary>
    public string? LogId { get; set; }

    /// <summary>The run's steps, oldest first, capped at <see cref="MaxHistory"/>.</summary>
    public List<MergeQueueEntryEvent> History { get; set; } = [];

    /// <summary>Earlier runs of this pull request, oldest first, capped at <see cref="MaxPastRuns"/>.</summary>
    public List<MergeQueuePastRun> PastRuns { get; set; } = [];

    public const int MaxHistory = 50;
    public const int MaxPastRuns = 10;

    public void Note(DateTime atUtc, string text)
    {
        History.Add(new MergeQueueEntryEvent { AtUtc = atUtc, State = State, Text = text });
        if (History.Count > MaxHistory) History.RemoveAt(0);
    }

    /// <summary><c>MergeQueueEntries/{provider}/{repositoryId}/{number}</c>.</summary>
    public static string DocumentId(string repositoryId, int number)
        => $"MergeQueueEntries/{MergeQueue.RepositorySuffix(repositoryId)}/{number.ToString(System.Globalization.CultureInfo.InvariantCulture)}";

    /// <summary>The queue branch of this entry (D5): <c>mq/{base}/pr-{n}</c>.</summary>
    public string QueueBranch => $"mq/{BaseBranch}/pr-{Number.ToString(System.Globalization.CultureInfo.InvariantCulture)}";
}

public enum EMergeQueueEntryState
{
    /// <summary>Waiting for its turn in the lane.</summary>
    Queued,

    /// <summary>The writer is (re)building the squashed commit on the latest base.</summary>
    Preparing,

    /// <summary>The regenerate workflow runs on the queue branch.</summary>
    Regenerating,

    /// <summary>The final commit is being written to the pull request's branch.</summary>
    Publishing,

    /// <summary>Waiting for every counted check on the final commit (O12).</summary>
    AwaitingChecks,

    /// <summary>A merge request is pending at the forge (D17).</summary>
    Merging,

    Merged,

    /// <summary>Removed by the queue, with a reason.</summary>
    Evicted,

    /// <summary>Removed by a person (<c>/dequeue</c>, label removed) or by the pull request closing.</summary>
    Dequeued,

    /// <summary>The enqueue itself was refused (role, draft, approvals, configuration, rules).</summary>
    Refused,

    /// <summary>
    /// A backport the App opened onto a release line went red, conflicted or was pushed over. It keeps its lane, so the
    /// line takes its backports in order, and resumes on a push to its branch or when its checks turn green (release lines
    /// recovery plan, segment C). The reason and message are in the eviction fields.
    /// </summary>
    Held,
}

/// <summary>A check the gate waits for that never reported, and where the wait comes from (#714 C3).</summary>
public sealed class MergeQueueMissingCheck
{
    public string Name { get; set; } = string.Empty;

    /// <summary>A ruleset or branch protection requires it; false: it reported on the head pinned at enqueue (O12, D45).</summary>
    public bool Required { get; set; }

    /// <summary>The ruleset that requires it; null for classic branch protection, an expected name, or rules that could not be read.</summary>
    public long? RulesetId { get; set; }

    public string? RulesetName { get; set; }

    /// <summary>Classic branch protection requires it.</summary>
    public bool BranchProtection { get; set; }

    /// <summary>Where the wait comes from, in words: "ruleset 'x' (id)", "branch protection", "reported on the queued head".</summary>
    public string Source()
        => !Required ? "reported on the queued head"
            : RulesetId is { } id ? $"required by ruleset '{RulesetName ?? id.ToString(System.Globalization.CultureInfo.InvariantCulture)}' ({id.ToString(System.Globalization.CultureInfo.InvariantCulture)})"
            : BranchProtection ? "required by the branch protection"
            : "required by the branch's rules";
}

public static class MergeQueueEntryStates
{
    public static bool IsTerminal(this EMergeQueueEntryState state)
        => state is EMergeQueueEntryState.Merged or EMergeQueueEntryState.Evicted or EMergeQueueEntryState.Dequeued or EMergeQueueEntryState.Refused;
}

/// <summary>How a command reached the queue (O8). Never who sent it: that is the actor.</summary>
public enum EMergeQueueCommandSource
{
    Label,
    Comment,

    /// <summary>The button in the merge-queue panel of the repository's CodeCoverage page (O8).</summary>
    Button,

    /// <summary>The "Add to merge queue" button on the queue's own check on the forge (merge-queue PRD §0 O30).</summary>
    Check,

    /// <summary>
    /// The dependency updater's enqueue-on-green (dependency-updates PRD R5, N7): raised by the app itself, never by a
    /// normaliser, for its own rolling pull request. The App counts as a writer and never reaches a bypass role, so every
    /// other condition (approval floor, rules, checks) holds as for a person.
    /// </summary>
    DependencyUpdates,

    /// <summary>
    /// A backport pull request the app opened (#570 M7, PRD D12): raised by the app itself, never by a normaliser. As for
    /// <see cref="DependencyUpdates"/>, the App counts as a writer and never reaches a bypass role.
    /// </summary>
    Backports,

    /// <summary>
    /// The pull request a FormatRepository or LintRepository run opened, queued at the requester's choice (#657 D5). The
    /// actor is the person who started the run, so their own role on the forge applies, as for a label.
    /// </summary>
    Formatting,
}

public sealed class MergeQueueEntryEvent
{
    public DateTime AtUtc { get; set; }
    public EMergeQueueEntryState State { get; set; }
    public string Text { get; set; } = string.Empty;
}

public sealed class MergeQueuePastRun
{
    public int Run { get; set; }
    public EMergeQueueEntryState State { get; set; }
    public string? Reason { get; set; }
    public string? PinnedHeadSha { get; set; }
    public string? MergeCommitSha { get; set; }
    public DateTime? FinishedAtUtc { get; set; }
}

/// <summary>
/// The configuration one run used: the file's behaviour (O15: <c>coverage.yml</c> on the default branch, O16) and the
/// owner's trust policy (approval floor O11, check exclusions O12), with where each value came from.
/// </summary>
public sealed class MergeQueueConfigSnapshot
{
    /// <summary>The branch and commit <c>coverage.yml</c> was read from.</summary>
    public string? ConfigRef { get; set; }

    public List<string> Branches { get; set; } = [];

    /// <summary><c>versioning.lines</c>' pattern when the file had one (#570 M7): a base it matches is a release line,
    /// whose regenerate workflow is the line tip's copy (D9), not the default branch's.</summary>
    public string? LinePattern { get; set; }

    public string Label { get; set; } = "merge-queue";

    public string? PostRebaseActionName { get; set; }

    public int PostRebaseTimeoutMinutes { get; set; } = 20;

    public EPostRebaseWhen PostRebaseWhen { get; set; }

    public List<string> RegeneratedPaths { get; set; } = [];

    public List<MergeQueueAutoResolveRule> AutoResolve { get; set; } = [];

    /// <summary>Failed checks re-run once each before evicting (D9).</summary>
    public int RetryFlaky { get; set; } = 1;

    public int ChecksTimeoutMinutes { get; set; } = 60;

    public EMergeQueueApprovalFloor ApprovalFloor { get; set; }

    public List<string> CheckExclusions { get; set; } = [];

    /// <summary>The role from which the enqueuer bypasses the queue's own rules (O22); re-checked before the merge.</summary>
    public EMergeQueueBypassRole BypassRole { get; set; }

    /// <summary>The keep-both default groups that were on (<c>keepBothDefaults</c>: json, ignoreFiles, changelog,
    /// xmlProjects; O35 #1, O36). Their rules are already in <see cref="AutoResolve"/>; this says which.</summary>
    public List<string> KeepBothDefaults { get; set; } = [];

    /// <summary>The opt-in presets (<c>autoResolveDefaults</c>), already expanded into <see cref="AutoResolve"/>.</summary>
    public List<string> AutoResolveDefaults { get; set; } = [];

    /// <summary>Every value above as displayed, with its source: <c>coverage.yml</c>, <c>default</c>, <c>organization</c>, <c>repository</c>.</summary>
    public List<MergeQueueConfigValue> Values { get; set; } = [];
}

/// <summary>
/// One regenerate workflow run of an entry (D14, O36). Its fields are the workflow hook's (<see cref="WorkflowHookRun"/>):
/// <see cref="WorkflowHookRun.Finished"/> is set when the entry leaves <see cref="EMergeQueueEntryState.Regenerating"/>
/// (the run's cancellation is queued then), and <see cref="WorkflowHookRun.Succeeded"/> means its <c>merge-queue-patch</c>
/// is published.
/// </summary>
public sealed class MergeQueueDispatch : WorkflowHookRun;

/// <summary>How the writer resolved one conflicted path (§10.6).</summary>
public sealed class MergeQueueResolution
{
    public string Path { get; set; } = string.Empty;

    /// <summary><c>take-base</c>, <c>keep-both</c>, <c>line-set</c>.</summary>
    public string Strategy { get; set; } = string.Empty;

    public bool Regenerate { get; set; }

    /// <summary>The index of the <see cref="MergeQueueConfigSnapshot.AutoResolve"/> rule that matched it; -1 unknown.</summary>
    public int Rule { get; set; } = -1;
}

/// <summary>A conflict strategy (§10.3). <see cref="TakeBase"/> is 0, so a snapshot stored before §10 reads as it was.</summary>
public enum EMergeQueueResolveStrategy
{
    TakeBase = 0,
    KeepBoth,
    LineSet,
    Evict,
    /// <summary>A three-way merge per key of MSBuild files and package.json (#570).</summary>
    KeyedMerge,
    /// <summary>A whitespace-only conflict takes the pull request's side; <c>formatting.yml</c> proves it (#657 D10, D17).</summary>
    Whitespace,
}

public sealed class MergeQueueConfigValue
{
    public string Key { get; set; } = string.Empty;
    public string Value { get; set; } = string.Empty;
    public string Source { get; set; } = string.Empty;
}

/// <summary>One <c>autoResolve</c> entry (O1, O2, O19, §10.3, O36): how a conflict in <see cref="Path"/> is resolved.</summary>
public sealed class MergeQueueAutoResolveRule
{
    public string Path { get; set; } = string.Empty;

    /// <summary>Top-level JSON keys whose lines may conflict (O2), take-base only; empty means any line of the file (O19).</summary>
    public List<string> Keys { get; set; } = [];

    /// <summary>The strategy; a snapshot stored before §10 has none and reads <see cref="EMergeQueueResolveStrategy.TakeBase"/>.</summary>
    public EMergeQueueResolveStrategy Strategy { get; set; }

    /// <summary>The validators the resolved content must pass (§10.4 step 4).</summary>
    public List<string> Validate { get; set; } = [];

    /// <summary>Whether a resolution under this rule regenerates (O36). The parser stores the effective value; null in an
    /// older snapshot means the strategy's default (take-base: yes).</summary>
    public bool? Regenerate { get; set; }

    /// <summary>The regenerate workflow for this rule (O36); null falls back to
    /// <see cref="MergeQueueConfigSnapshot.PostRebaseActionName"/>.</summary>
    public string? Action { get; set; }

    /// <summary>Where the rule came from: <c>coverage.yml @ &lt;ref&gt;</c>, <c>preset npm</c>, <c>default</c>.</summary>
    public string? Source { get; set; }

    /// <summary>The wire name of <see cref="Strategy"/>.</summary>
    public static string WireName(EMergeQueueResolveStrategy strategy) => strategy switch
    {
        EMergeQueueResolveStrategy.KeepBoth => "keep-both",
        EMergeQueueResolveStrategy.LineSet => "line-set",
        EMergeQueueResolveStrategy.Evict => "evict",
        EMergeQueueResolveStrategy.KeyedMerge => "keyed-merge",
        EMergeQueueResolveStrategy.Whitespace => "whitespace",
        _ => "take-base",
    };

    /// <summary>Whether a resolution under this rule needs a regenerate run.</summary>
    public bool Regenerates() => Regenerate ?? Strategy is EMergeQueueResolveStrategy.TakeBase or EMergeQueueResolveStrategy.Whitespace;
}

/// <summary>When the regenerate workflow runs (§5.2).</summary>
public enum EPostRebaseWhen
{
    /// <summary>Only when the resolver took the base side of a conflict.</summary>
    AutoResolved,
    Always,
    Never,
}

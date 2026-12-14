namespace CodeCoverage.Forge;

/// <summary>
/// The events the app reacts to, in its own vocabulary rather than any forge's (D21).
/// </summary>
/// <remarks>
/// <para>
/// <b>Derived from what the app does, not from what GitHub sends.</b> That distinction is the whole
/// design: enumerating a forge's event names and calling them canonical produces a vocabulary that
/// fits exactly one forge and has to be bent for the next. Each type here exists because some part
/// of this app takes a decision on it — a commit is recorded, builds are deleted, a name is
/// rewritten, a connection changes.
/// </para>
/// <para>
/// <b>An event only belongs here if all three forges can raise it.</b> Anything one forge alone can
/// say — GitHub's <c>check_run</c>, Projects V2 — keeps a forge-specific message and a recipient
/// that is honestly forge-specific. A neutral name over a single-forge concept is worse than an
/// honest one, because it invites an implementation that cannot exist (D17's reasoning, applied to
/// messages).
/// </para>
/// </remarks>
public static class ForgeEvents
{
    // Nothing here. The class is a documentation anchor for the records below, which live in this
    // file because they are one vocabulary and reading them apart loses the point.
}

/// <summary>
/// A fact about a repository, pull request or owner, in this app's vocabulary rather than any
/// forge's.
/// </summary>
/// <remarks>
/// <para>
/// ⚠️ <b>Implementing this is a commitment, not a label.</b> An event in this vocabulary must have a
/// producer in every forge library and a consumer in the app — <c>ForgeEventContractTests</c>
/// asserts both, because a declared event with neither is worse than a missing one: a gap is
/// obvious, while a promise the next person reasonably believes is not.
/// </para>
/// <para>
/// It also makes the set discoverable. Somebody writing the GitLab normaliser needs to know what
/// they are expected to raise, and "every record in this file" is not something a compiler or a
/// reader can check.
/// </para>
/// </remarks>
public interface IForgeEvent;

/// <summary>A commit arrived on a branch.</summary>
/// <param name="RepositoryId">The repository document this concerns.</param>
/// <param name="Branch">Branch name with any refs/heads/ prefix already stripped — that shape is GitHub's wire format, not ours.</param>
/// <param name="Sha">The new branch head.</param>
/// <param name="Message">Commit message, when the forge sends one.</param>
/// <param name="AuthoredAt">When the commit was authored, when the forge sends it.</param>
/// <remarks>
/// ⚠️ <b>Deliberately carries no parent sha</b>, and that is not an oversight. GitHub's <c>before</c>
/// is the previous ref tip, which is not the new commit's parent in three of the six push shapes: a
/// push of five commits reports the tip five commits back, a branch creation reports the all-zero
/// sha, and a force-push reports an abandoned tip that need not be an ancestor at all. Any forge's
/// equivalent field has the same problem, so the neutral event refuses to carry a value it cannot
/// define. The pull-request event is the one writer of a parent, and means something precise by it.
/// </remarks>
/// <param name="Created">The push created the branch (#570 M8c: a hand-pushed backport branch gets its pull request).</param>
/// <param name="PusherLogin">The signed delivery's sender (T1), whose role a hand-pushed backport branch is checked against.</param>
/// <param name="PushedByBot">A bot pushed it, the app's own installation among them: its backport branches open their
/// pull requests themselves, after regenerating.</param>
public sealed record BranchCommitPushed(
    string RepositoryId,
    string Branch,
    string Sha,
    string? Message,
    DateTimeOffset? AuthoredAt,
    bool Created = false,
    bool PushedByBot = false,
    string? PusherLogin = null) : IForgeEvent;

/// <summary>
/// A pull request was opened, reopened, had new commits pushed to it, was marked ready for review, or was retargeted.
/// </summary>
/// <param name="IsFirstOpen">
/// True for an open or reopen, false for a later push. The only consumer that cares is the pending
/// coverage comment, which must be posted once rather than on every push — and a forge that cannot
/// distinguish the two should report false, because a duplicate comment is worse than a missing one.
/// </param>
/// <param name="AuthorIsBot">
/// A pull request no human opened gets no "waiting for coverage" comment, because nothing will ever
/// arrive to replace it. Forges that cannot tell report false.
/// </param>
/// <remarks>
/// The three GitHub actions <c>opened</c>, <c>reopened</c> and <c>synchronize</c> collapse to this
/// one event because the app does the same thing for all three: re-record the head commit and its
/// base. Keeping them apart would export a distinction no consumer uses.
/// <para>
/// <c>ready_for_review</c> and an <c>edited</c> that changed the base join them (merge-queue PRD §0 O30): the
/// pull request may have just become one the merge queue can take, so the queue offers its button again, and
/// a retarget moves the base the coverage record keeps. A title or body edit raises nothing.
/// </para>
/// <para>
/// <paramref name="Additions"/>, <paramref name="Deletions"/> and <paramref name="ChangedFiles"/> are the pull request's
/// totals when the forge's event carries them (GitHub does, S2 of docs/coverage_pr_size_labels_PRD.md); null otherwise.
/// The size labeller reads them as an upper bound on the size, and as the fallback above GitHub's 3 000-file cap.
/// </para>
/// </remarks>
public sealed record PullRequestUpdated(
    string RepositoryId,
    int Number,
    string HeadSha,
    string HeadRef,
    string BaseRef,
    string BaseSha,
    string? Title,
    bool IsFirstOpen,
    bool AuthorIsBot,
    int? Additions = null,
    int? Deletions = null,
    int? ChangedFiles = null) : IForgeEvent;

/// <summary>
/// An open pull request was opened, reopened, or had its title or body edited by someone other than a bot
/// (docs/coverage_package_versioning_PRD.md D14). Carries no text: the consumer reads it fresh, because a queued message
/// may be older than the next edit.
/// </summary>
public sealed record PullRequestDescribed(string RepositoryId, int Number) : IForgeEvent;

/// <summary>
/// A person clicked a button of the "PR title" check (#693 D12): <see cref="Identifier"/> is one of
/// <c>PrTitleButtons</c>' identifiers. GitHub delivers the click only to the App that made the check run.
/// </summary>
public sealed record PullRequestTypeChosen(string RepositoryId, int Number, string Identifier, string ActorLogin) : IForgeEvent;

/// <summary>A pull request was merged.</summary>
/// <param name="HeadRef">The source branch, for the optional delete-after-merge courtesy.</param>
/// <remarks>
/// ⚠️ <b>Merged, not closed.</b> The two are not interchangeable: retention surrenders a merged pull
/// request's build data, while a closed-unmerged one keeps it, because it may reopen and nothing
/// about it is final. A forge that reports only "closed" must determine mergedness before raising
/// this, and raise nothing if it cannot — deleting builds on a guess is unrecoverable.
/// </remarks>
/// <param name="HeadIsFromSameRepository">
/// False when the request came from a fork. ⚠️ Load-bearing for the delete-after-merge courtesy: a
/// fork's head branch lives in a repository we were never given write access to and whose owner
/// still wants it, and the opt-in lives on the <em>base</em> repository, which cannot speak for it.
/// A forge that cannot tell must report false — declining to delete is recoverable, deleting
/// someone else's branch is not.
/// </param>
/// <param name="MergeCommitSha">
/// The commit the merge created on the base branch, when the forge's event names it (GitHub's
/// <c>merge_commit_sha</c>). The merge queue records it when this event, rather than its own poll,
/// completes a merge it requested (merge-queue PRD §0 D94); null when the forge does not say.
/// </param>
/// <param name="BaseRef">
/// The branch it was merged into. The pull requests that are based on its source branch move there before that branch is
/// deleted (#742); null when the forge does not say, and then the branch stays.
/// </param>
public sealed record PullRequestMerged(
    string RepositoryId,
    int Number,
    string? HeadRef,
    bool HeadIsFromSameRepository,
    string? MergeCommitSha = null,
    string? BaseRef = null) : IForgeEvent;

/// <summary>A repository changed its name or moved to a different owner.</summary>
/// <remarks>
/// The stored document keeps its id — the forge's numeric id is stable across a rename, which is
/// exactly why ids are keyed on it rather than on the name. ⚠️ Bitbucket slugs are renameable
/// <em>and reusable</em>, so a Bitbucket implementation must not treat a name as an identity.
/// </remarks>
/// <param name="PreviousFullName">
/// The <c>owner/name</c> we knew it by until now, or null when the forge cannot say.
/// <para>
/// ⚠️ <b>Carried on the event rather than read from the document, because by the time a consumer
/// runs the document may already say the new name.</b> A forge library that upserts repository
/// metadata from the same payload will have overwritten it, and then the alias appended would be
/// the name it already has — which is not an alias, it is a no-op that looks like one. The value a
/// consumer needs is the one only the producer still knows.
/// </para>
/// </param>
public sealed record RepositoryRenamed(
    string RepositoryId,
    string NewName,
    string NewFullName,
    string NewOwnerLogin,
    string? PreviousFullName) : IForgeEvent;

/// <summary>An account (user or organisation) changed its login.</summary>
/// <param name="NewAvatarUrl">
/// The account's avatar as of the rename, when the forge sends one. Carried here rather than on an
/// event of its own because every forge reports it alongside the rename, and a separate
/// "avatar changed" event would have no consumer.
/// </param>
/// <remarks>
/// ⚠️ The account keeps its numeric id, so the document is the same one — but its login, and the
/// owner half of every full name beneath it, are now wrong. Renaming an owner is therefore not a
/// one-document change; it rewrites every repository under it.
/// </remarks>
public sealed record OwnerRenamed(
    string AccountId,
    string NewLogin,
    string? NewAvatarUrl) : IForgeEvent;

/// <summary>
/// Whether we can still act on a repository changed.
/// </summary>
/// <param name="Connected">True when access was granted or restored, false when it was lost.</param>
/// <param name="Reason">
/// Why, in terms a user could read. Stored on the repository, so it survives to explain a disconnected
/// row long after the event.
/// </param>
/// <remarks>
/// <b>This is where GitHub's installation events land, and why they do not need a neutral name of
/// their own.</b> An installation is GitHub's <em>mechanism</em> for granting access; the domain
/// fact is that a repository became reachable or stopped being so. GitLab would raise this from a
/// revoked group token, Bitbucket from an uninstalled app — different mechanisms, same fact. Naming
/// the event after the mechanism would have made it GitHub-only for no reason (D15).
/// </remarks>
/// <param name="ReportedByAccountId">
/// The account whose access changed, when the forge can say which one — or null when the fact is
/// about the repository itself rather than about somebody's access to it (a deletion, say).
/// <para>
/// ⚠️ <b>Load-bearing for a lost-access event, and it settles an ordering hazard without needing an
/// order.</b> When one repository moves between two owners we both have access to, three events
/// describe the move and arrive in no guaranteed sequence: the old owner reports losing it, the new
/// owner reports gaining it. A consumer that acts on the loss unconditionally would disconnect a
/// repository it can plainly still see, and leave it that way until the next reconcile.
/// </para>
/// <para>
/// With this, the consumer compares: if the repository has already been re-parented, the loss is
/// the <em>old</em> owner reporting something that is no longer theirs, and it is stale. If it has
/// not, the loss is current. Correct whichever way round the two arrive — which is the only way to
/// be correct, because there is no order to rely on.
/// </para>
/// </param>
public sealed record RepositoryConnectionChanged(
    string RepositoryId,
    bool Connected,
    string? Reason,
    string? ReportedByAccountId = null) : IForgeEvent;

// ── The merge queue (merge-queue PRD M5) ──────────────────────────────────────────────────────────────
//
// Every forge can raise these: GitLab and Bitbucket have labels or comments, pipelines and commit statuses
// too. Only the GitHub normaliser raises them today (O7: GitHub only in this PR; the others under #422).

/// <summary>
/// Somebody asked the merge queue to take a pull request, or to let it go (O8).
/// </summary>
/// <param name="ActorLogin">
/// ⚠️ <b>The authenticated actor, never text from the request (T1).</b> For a label, a comment or a click on the queue
/// check's button that is the signed webhook's sender; for the repository page's button, the signed-in user's linked
/// forge login. A comment saying "/queue as @maintainer" is still the commenter's, and a click on the App's own check is
/// the clicker's. A normaliser that cannot name the actor must raise nothing.
/// </param>
/// <param name="Label">The label added or removed, for <see cref="EMergeQueueCommandSource.Label"/>: the queue compares it
/// with the configured one, which the normaliser does not know.</param>
/// <param name="CommentId">The comment that held the command, for <see cref="Entities.EMergeQueueCommandSource.Comment"/>: the
/// command lifecycle reacts on it (#660).</param>
/// <remarks>
/// A normaliser drops commands a bot sent, the App's own label removals included: the queue only ever acts for a
/// person (§0 D46).
/// </remarks>
public sealed record MergeQueueCommandIssued(
    string RepositoryId,
    int Number,
    EMergeQueueCommand Command,
    string ActorLogin,
    Entities.EMergeQueueCommandSource Source,
    string? Label = null,
    long? CommentId = null) : IForgeEvent;

public enum EMergeQueueCommand
{
    Enqueue,
    Dequeue,
}

/// <summary>A pull request was closed without being merged.</summary>
/// <remarks>The merged close is <see cref="PullRequestMerged"/>; the two are never raised for the same close.</remarks>
public sealed record PullRequestClosed(string RepositoryId, int Number) : IForgeEvent;

/// <summary>A closed pull request was reopened (#683 H5).</summary>
/// <param name="HeadRef">Its head branch, by which the dependency updater recognises a rolling pull request it no longer tracks.</param>
public sealed record PullRequestReopened(string RepositoryId, int Number, string HeadRef) : IForgeEvent;

/// <summary>A CI run (a GitHub Actions workflow run, a GitLab pipeline) finished.</summary>
/// <param name="HeadSha">The commit the run built, which the queue compares with the commit it asked for (D14).</param>
/// <param name="Conclusion">The forge's word; the queue re-reads the run before acting on it.</param>
public sealed record CiRunCompleted(string RepositoryId, long RunId, string HeadSha, string? Conclusion) : IForgeEvent;

/// <summary>
/// A workflow run that asked the server for version tags finished: one with a <see cref="Entities.VersioningRun"/> record.
/// Raised whether or not anything else is waiting on the repository, and only for such a run.
/// </summary>
/// <param name="HtmlUrl">The run's page, for the comment that names what it published.</param>
public sealed record VersioningRunCompleted(string RepositoryId, long RunId, int RunAttempt, string? Conclusion, string? HtmlUrl) : IForgeEvent;

/// <summary>
/// A run that an automatic release waits for finished (docs/automatic_releases_PRD.md D4): the followed workflow, on the
/// default branch or on a line that was just promoted. Raised only for a repository that releases by itself.
/// </summary>
/// <remarks>Carries no verdict: the check reads the workflow's runs and decides.</remarks>
public sealed record ReleaseWorkflowRunCompleted(string RepositoryId, long RunId, int RunAttempt) : IForgeEvent;

/// <summary>A check or status on a commit was created or changed state.</summary>
/// <remarks>Carries no verdict: the queue re-reads every check on the commit and decides with <see cref="CheckGate"/>.</remarks>
public sealed record CommitChecksChanged(string RepositoryId, string Sha) : IForgeEvent;

/// <summary>A review was submitted on, or dismissed from, a pull request.</summary>
public sealed record PullRequestReviewed(string RepositoryId, int Number) : IForgeEvent;

/// <summary>
/// A check run or commit status reported on a commit of the repository, whatever its outcome (merge-queue PRD §11, D108):
/// one of the names the merge queue's exclusion lists may pick.
/// </summary>
/// <param name="Kind">Null when the source had the name alone.</param>
/// <param name="AppSlug">The App that made the check run, when the forge says so.</param>
/// <remarks>
/// Raised whether or not the queue is busy, unlike the signals above, but only for a name that is new or a day stale
/// (<see cref="Entities.ForgeCheck.Due"/>), so a repository is not rewritten on every delivery. The App's own check runs
/// are not raised.
/// </remarks>
/// <param name="OnPullRequest">
/// It reported on a pull request (or on the queue's commit for one), which makes it eligible as a ruleset's required
/// check (#554).
/// </param>
public sealed record CheckReported(string RepositoryId, string Name, Entities.EForgeCheckKind? Kind, string? AppSlug, bool OnPullRequest = false,
    long? AppId = null) : IForgeEvent;

// ── The dependency updater (dependency-updates PRD §7.5, §7.6, R10) ────────────────────────────────────────────────
//
// Every forge has comments, releases (or tags) and an advisory feed; only the GitHub normaliser raises these today.

/// <summary>
/// A person wrote one of the dependency updater's comment commands (§7.5, R6) as the first word of a NEW comment on a pull
/// request: <c>approve</c>, <c>hold</c>, <c>unhold</c>, <c>bisect</c> or <c>refresh</c>.
/// </summary>
/// <param name="ActorLogin">The signed webhook's sender (T1), never text from the comment. A normaliser drops edited comments,
/// comments a bot or the App itself wrote, and raises nothing when it cannot name the actor (gap E).</param>
/// <param name="Argument">The rest of the first line (a group or package name), trimmed; null when there is none.</param>
/// <remarks>Whether the pull request is the bot's, and whether the actor may command it, is the saga's to decide (the
/// role is read from the forge per command, R6).</remarks>
public sealed record DependencyCommandIssued(
    string RepositoryId,
    int Number,
    long CommentId,
    EDependencyCommand Command,
    string? Argument,
    string ActorLogin,
    bool Malformed = false) : IForgeEvent;

public enum EDependencyCommand
{
    Approve,
    Hold,
    Unhold,
    Bisect,
    Refresh,
}

/// <summary>
/// A repository published a release (§7.6, gap E): one of the three facts an "own package" needs, the others being that the
/// repository is on the same account and declares the package. <paramref name="PublishedAt"/> is the forge's time, compared
/// with the registry's publish time the lookup reports.
/// </summary>
/// <param name="Notes">#693 M11: the Release's title, body and flags, which the changelog page copies.</param>
public sealed record ReleasePublished(string RepositoryId, string Tag, DateTimeOffset PublishedAt, ForgeReleaseNotes? Notes = null) : IForgeEvent;

/// <summary>
/// #693 M11: a published Release's notes were edited (D3: corrections after a release edit only the Release), so the
/// changelog page's copy follows them.
/// </summary>
public sealed record ReleaseEdited(string RepositoryId, string Tag, ForgeReleaseNotes Notes) : IForgeEvent;

/// <summary>A Release's text as the forge holds it.</summary>
/// <param name="Target">The branch or commit the Release names (GitHub's <c>target_commitish</c>).</param>
public sealed record ForgeReleaseNotes(string Name, string Body, bool Prerelease, string? Target);

/// <summary>
/// The forge's advisory feed named a vulnerable dependency of the repository (R10): it skips the schedule and the cooldown.
/// </summary>
/// <param name="Ecosystem">The ecosystem as the lookup records name it (<c>npm</c>, <c>nuget</c>, <c>pypi</c>, …), mapped by
/// the normaliser from the forge's own word.</param>
public sealed record DependencyAlertRaised(string RepositoryId, string Ecosystem, string DepName, string? Advisory) : IForgeEvent;

// ── Package versioning (#153) ─────────────────────────────────────────────────────────────────────────────────────

/// <summary>
/// A person asked for a merged pull request to be applied to release lines (#153 M10, PRD D10): a <c>backport: 8.x</c>
/// label added to a merged pull request, such a label on a pull request as it merged, or a <c>/backport 8.x 9.x</c> comment.
/// </summary>
/// <param name="Lines">What the person wrote, as <see cref="BackportCommand"/> accepts it: a major (<c>8</c>, <c>8.x</c>) or a
/// branch name. Whether each names a release branch is the recipient's to decide, from the repository's configuration.</param>
/// <param name="ActorLogin">The signed webhook's sender (T1), never text from the comment or the label. A normaliser drops
/// what a bot or the App itself did, and raises nothing when it cannot name the actor.</param>
/// <param name="Draft">The comment said <c>--draft</c> (#570 D7): a conflicting line gets a draft pull request with the
/// conflict markers, whatever <c>backport.onConflict</c> says.</param>
/// <param name="CommentId">The <c>/backport</c> comment, for <see cref="EBackportSource.Comment"/> (#660).</param>
public sealed record BackportRequested(string RepositoryId, int Number, IReadOnlyList<string> Lines, string ActorLogin, EBackportSource Source,
    bool Draft = false, long? CommentId = null) : IForgeEvent;

/// <summary>
/// A person asked for release lines to be promoted (segment P): a <c>/release</c> comment on an issue or a pull request.
/// </summary>
/// <param name="Number">The issue or pull request the comment is on; the answer is posted there.</param>
/// <param name="ActorLogin">The signed webhook's sender, never text from the comment. Whether that person may release is
/// read from the forge per request (P3).</param>
/// <param name="CommentId">The <c>/release</c> comment (#660).</param>
public sealed record ReleaseRequested(string RepositoryId, int Number, ReleaseCommentRequest Request, string ActorLogin, long? CommentId = null) : IForgeEvent;

/// <summary>
/// A person pushed a new tag (segment P, P5): in a repository whose current lines are promoted, a version tag is
/// validated, recorded and moved to its line's next promotion commit, and an invalid one is deleted.
/// </summary>
/// <param name="Tag">The tag's name, without <c>refs/tags/</c>.</param>
/// <param name="TagObject">What the ref points at (an annotated tag's object, or the commit): the lease of the deletion.</param>
/// <param name="PusherLogin">The signed webhook's sender; bots (the App, the versioning action) are never reported.</param>
public sealed record TagPushed(string RepositoryId, string Tag, string TagObject, string PusherLogin) : IForgeEvent;

public enum EBackportSource
{
    /// <summary>A label added to a pull request that had already merged.</summary>
    Label,
    /// <summary>Labels the pull request carried when it merged.</summary>
    Merge,
    /// <summary>A <c>/backport</c> comment.</summary>
    Comment,
}

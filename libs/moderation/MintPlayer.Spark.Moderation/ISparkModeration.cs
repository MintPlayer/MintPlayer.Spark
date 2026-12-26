namespace MintPlayer.Spark.Moderation;

/// <summary>
/// Moderation as a service — what the <c>/spark/moderation/*</c> endpoints call, for application
/// code that needs the same operations. Every member authorizes the <b>current</b> user exactly as
/// the endpoint does: a target the caller cannot see is a <c>SparkRowLevelAccessDeniedException</c>
/// (answered 404), a missing right a <c>SparkAccessDeniedException</c>, a rule a
/// <c>SparkValidationException</c> (400) and a quota a <c>SparkThrottledException</c> (429).
/// </summary>
public interface ISparkModeration
{
    /// <summary>Casts (+1 / −1) or withdraws (0) the current user's vote. Requires <c>Vote/T</c> or <c>Downvote/T</c>.</summary>
    Task<ModerationVoteState> VoteAsync(Guid objectTypeId, string id, int direction, CancellationToken cancellationToken = default);

    /// <summary>The score and the current user's vote for each visible id (invisible ids are left out).</summary>
    Task<IReadOnlyList<ModerationVoteState>> GetVotesAsync(Guid objectTypeId, IReadOnlyCollection<string> ids, CancellationToken cancellationToken = default);

    /// <summary>Flags a target for review. Requires <c>Flag/T</c>. Idempotent per user and target.</summary>
    Task FlagAsync(Guid objectTypeId, string id, string reason, CancellationToken cancellationToken = default);

    /// <summary>Locks a target: saves and deletes are refused (400) for everyone without <c>Lock/T</c>.</summary>
    Task LockAsync(Guid objectTypeId, string id, string? reason, CancellationToken cancellationToken = default);

    /// <summary>Lifts a lock. Requires <c>Lock/T</c>.</summary>
    Task UnlockAsync(Guid objectTypeId, string id, CancellationToken cancellationToken = default);

    /// <summary>
    /// Suspends an account: Identity lockout + security-stamp refresh, an immediate server-side write
    /// block, and no reputation groups. Requires <c>Suspend/Moderation</c>.
    /// </summary>
    Task SuspendAsync(string userId, int? days, string? reason, string? caseId = null, CancellationToken cancellationToken = default);

    /// <summary>Lifts a suspension. Requires <c>Suspend/Moderation</c>.</summary>
    Task UnsuspendAsync(string userId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Treats <paramref name="duplicateId"/> as a sock puppet of <paramref name="intoId"/>: every vote
    /// the duplicate cast is reversed (rule <c>merge</c>). Requires <c>Suspend/Moderation</c>.
    /// </summary>
    Task MergeAccountsAsync(string duplicateId, string intoId, string? caseId = null, CancellationToken cancellationToken = default);

    /// <summary>A user's reputation (total, pending, earned privileges).</summary>
    Task<ModerationReputation> GetReputationAsync(string userId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Decides a review case. Flag cases: <c>uphold</c> / <c>decline</c>. Fraud cases: <c>dismiss</c>,
    /// <c>reverse</c> (the case's votes), <c>merge</c> (needs <paramref name="accountId"/>, the duplicate)
    /// and <c>suspend</c> (escalate; needs <paramref name="accountId"/>). Requires <c>Review/Moderation</c>
    /// (and <c>Suspend/Moderation</c> for merge and suspend). Audited.
    /// </summary>
    Task DecideAsync(string caseId, string decision, string? accountId = null, string? reason = null, CancellationToken cancellationToken = default);

    /// <summary>
    /// Removes an <see cref="IModerationRemovable"/> target: stamps <c>RemovedAt</c>, keeps a statement of reasons
    /// (<see cref="Documents.ModerationRemoval"/>) and upholds the target's open flag/notice case. Requires
    /// <c>Remove/T</c>; <paramref name="ground"/> is a configured code and <paramref name="reason"/> is required.
    /// Hides nothing by itself: the application's row rules do. Audited.
    /// </summary>
    Task RemoveAsync(Guid objectTypeId, string id, string ground, string reason, string? caseId = null, CancellationToken cancellationToken = default);

    /// <summary>Undoes a removal (and accepts its open appeal). Requires <c>Remove/T</c>. Audited.</summary>
    Task ReinstateAsync(Guid objectTypeId, string id, string? reason, CancellationToken cancellationToken = default);

    /// <summary>
    /// The standing removal of a document, or null when it was never removed or has been reinstated. It stays
    /// after the document is deleted. <b>No authorization</b>: for application code only, never to be answered
    /// to a client as it is.
    /// </summary>
    Task<Documents.ModerationRemoval?> GetRemovalAsync(string targetId, CancellationToken cancellationToken = default);

    /// <summary>The target's author appeals its removal, once per removal; opens a case of kind <c>appeal</c>.</summary>
    Task AppealAsync(Guid objectTypeId, string id, string text, CancellationToken cancellationToken = default);

    /// <summary>
    /// Accepts (<paramref name="reinstate"/>) or declines an open appeal. Requires <c>Remove/T</c>; a reason is
    /// required. Who decided is recorded; it may be the moderator who removed.
    /// </summary>
    Task DecideAppealAsync(Guid objectTypeId, string id, bool reinstate, string reason, CancellationToken cancellationToken = default);

    /// <summary>
    /// Reports a target, also without an account: needs <c>Notice/T</c> (grant it to the anonymous group). Joins
    /// the target's flag case. Rate-limited per target and per network (429).
    /// </summary>
    Task NoticeAsync(Guid objectTypeId, string id, ModerationNoticeInput notice, CancellationToken cancellationToken = default);

    /// <summary>
    /// For application code that stores an <see cref="IModeratable"/> itself (a raw session write is not
    /// intercepted). <paramref name="id"/> is the document id it will have. Needs a signed-in caller; <b>no right
    /// is checked</b>.
    /// <list type="bullet">
    /// <item>Nothing stored under the id: refuses a suspended caller and an id with a standing removal (400),
    /// applies the new-account throttle (429; the counter is on the request session, so it commits with the
    /// caller's <c>SaveChangesAsync</c>) and stamps <c>AuthorId</c> and <c>PostedAt</c>.</item>
    /// <item>Something stored: refuses a suspended caller, a lock and a removal as the save pipeline does, and
    /// restores <c>AuthorId</c>, <c>PostedAt</c> and <c>RemovedAt</c> from the stored document.</item>
    /// </list>
    /// </summary>
    Task EnsureMayPostAsync<T>(T entity, string id, CancellationToken cancellationToken = default) where T : class, IModeratable;
}

/// <summary>What a report carries. Each text is bounded.</summary>
public sealed class ModerationNoticeInput
{
    /// <summary>A code of <c>Spark:Moderation:Grounds</c>.</summary>
    public string? Ground { get; set; }
    public string? Explanation { get; set; }
    /// <summary>The reporter's name. Personal data.</summary>
    public string? Name { get; set; }
    /// <summary>Where to tell the reporter the outcome. Required without an account. Personal data.</summary>
    public string? Email { get; set; }
    /// <summary>The reporter states the report is made in good faith. Required.</summary>
    public bool GoodFaith { get; set; }
}

/// <summary>
/// Told of moderation decisions, after they are stored. Register any number
/// (<c>services.AddScoped&lt;IModerationDecisionHandler, MyMailer&gt;()</c>). Delivery is durable, through Spark
/// Messaging, per handler and at least once: a handler that throws is logged and retried, and never undoes the
/// decision. It runs outside the request (no current user). The document is read at delivery time.
/// </summary>
public interface IModerationDecisionHandler
{
    Task RemovedAsync(Documents.ModerationRemoval removal, CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>Also after an accepted appeal.</summary>
    Task ReinstatedAsync(Documents.ModerationRemoval removal, CancellationToken cancellationToken) => Task.CompletedTask;

    Task AppealDeclinedAsync(Documents.ModerationRemoval removal, CancellationToken cancellationToken) => Task.CompletedTask;

    Task NoticeReceivedAsync(Documents.ModerationNotice notice, CancellationToken cancellationToken) => Task.CompletedTask;

    Task NoticeDecidedAsync(Documents.ModerationNotice notice, bool upheld, CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary>A target's score and the caller's vote.</summary>
public sealed class ModerationVoteState
{
    public required string Id { get; init; }
    public int Score { get; init; }
    public int Up { get; init; }
    public int Down { get; init; }
    /// <summary>The caller's vote: +1, −1 or 0.</summary>
    public int MyVote { get; init; }
    public bool Locked { get; init; }

    /// <summary>
    /// Whether the caller holds <c>Vote</c> on the target's type (an earned privilege or a group
    /// grant), so a widget can disable the arrow instead of offering a click the server refuses. Not
    /// a promise the vote is accepted: an own post, a lock or a suspension still refuse it.
    /// </summary>
    public bool CanUpvote { get; init; }

    /// <summary>As <see cref="CanUpvote"/>, for <c>Downvote</c>.</summary>
    public bool CanDownvote { get; init; }
}

/// <summary>A user's reputation as shown on a badge.</summary>
public sealed class ModerationReputation
{
    public required string UserId { get; init; }
    public int Total { get; init; }
    public int Pending { get; init; }
    public IReadOnlyList<string> Privileges { get; init; } = [];
    public bool Suspended { get; init; }

    /// <summary>
    /// Whether the caller holds <c>Review/Moderation</c> — earned or granted (a moderator) — so a
    /// client shows the review-queue link only to someone the queue will not refuse. Set on the
    /// caller's own reputation only; someone else's badge never carries it.
    /// </summary>
    public bool CanReview { get; init; }
}

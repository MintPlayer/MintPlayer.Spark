using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>A removal as <c>/spark/moderation/removal</c> answers it. The author is not told who decided.</summary>
public sealed class ModerationRemovalStatement
{
    public required string TargetId { get; init; }
    public required string TargetType { get; init; }
    public required string Ground { get; init; }
    public required string Reason { get; init; }
    public DateTime RemovedAtUtc { get; init; }
    public required string Status { get; init; }
    public string? AppealText { get; init; }
    public DateTime? AppealedAtUtc { get; init; }
    public string? AppealDecisionReason { get; init; }
    public DateTime? AppealDecidedAtUtc { get; init; }
    /// <summary>For holders of <c>Remove/T</c> only.</summary>
    public string? RemovedBy { get; init; }
    public string? AppealDecidedBy { get; init; }
    public string? CaseId { get; init; }
    /// <summary>The caller is the author and has not appealed yet.</summary>
    public bool CanAppeal { get; init; }
}

/// <summary>Removal, reinstatement, appeal and notices.</summary>
[Register(ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAdd)]
internal sealed partial class ModerationRemovals
{
    public const int MaxTextLength = 5000;
    public const int MaxNameLength = 200;
    public const int MaxEmailLength = 254;
    private const int MaxAttempts = 4;

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ModerationTargets targets;
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly ModerationWrites writes;
    [Inject] private readonly ModerationCases cases;
    [Inject] private readonly ReputationLedger ledger;
    [Inject] private readonly ModerationAudit audit;
    [Inject] private readonly ModerationIpHasher ipHasher;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
    [Inject] private readonly IOptions<SparkModerationOptions> options;
    [Inject] private readonly TimeProvider timeProvider;

    private DateTime UtcNow => timeProvider.GetUtcNow().UtcDateTime;

    public async Task RemoveAsync(Guid objectTypeId, string id, string ground, string reason, string? caseId, CancellationToken cancellationToken)
    {
        var actor = RequireUser();
        var target = await targets.ResolveAsync(objectTypeId, id);
        await permissions.EnsureAuthorizedAsync(ModerationRights.Remove, target.TypeName, cancellationToken);
        if (target.Entity is not IModerationRemovable)
            throw new SparkValidationException("This type cannot be removed by a moderator.");
        ground = RequireGround(ground);
        reason = RequireText(reason, "reason", "Say why you remove this.");
        var flagCaseId = ModerationIds.FlagCase(target.Id).Value;
        if (!string.IsNullOrEmpty(caseId) && !string.Equals(caseId, flagCaseId, StringComparison.OrdinalIgnoreCase))
            throw new SparkValidationException("That case is not about this content.", "caseId");

        var now = UtcNow;
        IReadOnlySet<string> users = new HashSet<string>();
        await using (var write = writes.Begin())
        {
            var session = write.Session;
            var removalId = ModerationIds.Removal(target.Id).Value;
            var removal = await session.LoadAsync<ModerationRemoval>(removalId, cancellationToken);
            var entity = await session.LoadAsync(target.ClrType, target.Id, cancellationToken) as IModerationRemovable
                         ?? throw new SparkRowLevelAccessDeniedException($"Moderation/{objectTypeId}");
            if (removal is not null && removal.Status != ModerationRemovalStatus.Reinstated && entity.RemovedAt is not null)
                throw new SparkValidationException("This was already removed.");

            entity.RemovedAt = timeProvider.GetUtcNow();
            if (removal is null)
            {
                removal = new ModerationRemoval();
                await session.StoreAsync(removal, string.Empty, removalId, cancellationToken);
            }
            removal.TargetId = target.Id;
            removal.TargetType = target.TypeName;
            removal.AuthorId = target.AuthorId;
            removal.Ground = ground;
            removal.Reason = reason;
            removal.RemovedBy = actor;
            removal.RemovedAtUtc = now;
            removal.Status = ModerationRemovalStatus.Removed;
            removal.CaseId = null;
            removal.AppealText = null;
            removal.AppealedAtUtc = null;
            removal.AppealDecisionReason = null;
            removal.AppealDecidedBy = null;
            removal.AppealDecidedAtUtc = null;

            var reviewCase = await session.LoadAsync<ReviewCase>(flagCaseId, cancellationToken);
            if (reviewCase is { Status: ModerationCaseStatus.Open })
            {
                users = await cases.SettleReportsAsync(write, reviewCase, ModerationCaseStatus.Upheld, now, cancellationToken);
                ModerationCases.Close(reviewCase, ModerationCaseStatus.Upheld, "remove", actor, now);
                removal.CaseId = flagCaseId;
            }
            else if (!string.IsNullOrEmpty(caseId))
                removal.CaseId = flagCaseId;

            await write.NotifyAsync(ModerationDecisionDelivery.Removed, typeof(ModerationRemoval), removalId, cancellationToken: cancellationToken);
            await write.SaveAsync(cancellationToken);
        }

        await ledger.RecomputeAsync(users, cancellationToken);
        await audit.WriteAsync("remove", target.Id, target.TypeName, target.AuthorId, caseId, reason, ground, cancellationToken);
    }

    public async Task ReinstateAsync(Guid objectTypeId, string id, string? reason, CancellationToken cancellationToken)
    {
        var actor = RequireUser();
        var (typeName, clrType) = await RequireRemovableAsync(objectTypeId, id, cancellationToken);
        reason = string.IsNullOrWhiteSpace(reason) ? null : Bounded(reason.Trim(), "reason", MaxTextLength);

        var now = UtcNow;
        string? authorId;
        await using (var write = writes.Begin())
        {
            var removal = await LoadRemovalAsync(write.Session, id, typeName, cancellationToken);
            if (removal is null || removal.Status == ModerationRemovalStatus.Reinstated)
                throw new SparkValidationException("This was not removed.");
            authorId = removal.AuthorId;
            var appealed = removal.Status == ModerationRemovalStatus.Appealed;
            if (appealed)
                await DecideAsync(write.Session, removal, true, reason, actor, now, cancellationToken);
            await ApplyReinstatementAsync(write, removal, clrType, cancellationToken);
            await write.SaveAsync(cancellationToken);
        }

        await audit.WriteAsync("reinstate", id, typeName, authorId, reason: reason, cancellationToken: cancellationToken);
    }

    public async Task AppealAsync(Guid objectTypeId, string id, string text, CancellationToken cancellationToken)
    {
        var userId = RequireUser();
        var target = await targets.ResolveAsync(objectTypeId, id);
        if (target.AuthorId != userId)
            throw new SparkRowLevelAccessDeniedException($"Moderation/{objectTypeId}");
        text = RequireText(text, "text", "Say why you appeal.");

        var now = UtcNow;
        var caseId = ModerationIds.AppealCase(target.Id).Value;
        await using (var write = writes.Begin())
        {
            var session = write.Session;
            var removal = await LoadRemovalAsync(session, target.Id, target.TypeName, cancellationToken);
            if (removal is null || removal.Status == ModerationRemovalStatus.Reinstated)
                throw new SparkValidationException("This was not removed.");
            if (removal.Status != ModerationRemovalStatus.Removed)
                throw new SparkValidationException("You have already appealed this removal.");

            removal.Status = ModerationRemovalStatus.Appealed;
            removal.AppealText = text;
            removal.AppealedAtUtc = now;

            var reviewCase = await session.LoadAsync<ReviewCase>(caseId, cancellationToken);
            if (reviewCase is null)
            {
                reviewCase = new ReviewCase { Kind = "appeal", TargetId = target.Id, TargetType = target.TypeName, OpenedAtUtc = now };
                await session.StoreAsync(reviewCase, string.Empty, caseId, cancellationToken);
            }
            else
                ModerationCases.Reopen(reviewCase, now);
            reviewCase.AccountIds = [userId];
            reviewCase.Summary = Summary(text);
            await write.SaveAsync(cancellationToken);
        }

        await audit.WriteAsync("appeal", target.Id, target.TypeName, userId, caseId, cancellationToken: cancellationToken);
    }

    public async Task DecideAppealAsync(Guid objectTypeId, string id, bool reinstate, string reason, CancellationToken cancellationToken)
    {
        var actor = RequireUser();
        var (typeName, clrType) = await RequireRemovableAsync(objectTypeId, id, cancellationToken);
        reason = RequireText(reason, "reason", "Say why you decide this.");

        var now = UtcNow;
        string? authorId;
        await using (var write = writes.Begin())
        {
            var removal = await LoadRemovalAsync(write.Session, id, typeName, cancellationToken);
            if (removal is not { Status: ModerationRemovalStatus.Appealed })
                throw new SparkValidationException("There is no open appeal.");
            authorId = removal.AuthorId;
            await DecideAsync(write.Session, removal, reinstate, reason, actor, now, cancellationToken);
            if (reinstate)
                await ApplyReinstatementAsync(write, removal, clrType, cancellationToken);
            else
            {
                removal.Status = ModerationRemovalStatus.AppealDeclined;
                await write.NotifyAsync(ModerationDecisionDelivery.AppealDeclined, typeof(ModerationRemoval), removal.Id.Value, cancellationToken: cancellationToken);
            }
            await write.SaveAsync(cancellationToken);
        }

        await audit.WriteAsync("appeal:" + (reinstate ? "reinstate" : "decline"), id, typeName, authorId,
            ModerationIds.AppealCase(id).Value, reason, cancellationToken: cancellationToken);
    }

    public async Task<ModerationRemoval?> GetRemovalAsync(string targetId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(targetId))
            return null;
        using var session = store.OpenSession();
        var removal = await session.LoadAsync<ModerationRemoval>(ModerationIds.Removal(targetId).Value, cancellationToken);
        return removal is { Status: not ModerationRemovalStatus.Reinstated } ? removal : null;
    }

    public async Task<ModerationRemovalStatement?> GetStatementAsync(Guid objectTypeId, string id, CancellationToken cancellationToken)
    {
        var target = await targets.ResolveAsync(objectTypeId, id);
        var isAuthor = currentUser.IsAuthenticated && currentUser.Id is { Length: > 0 } userId && userId == target.AuthorId;
        var canRemove = await permissions.IsAllowedAsync(ModerationRights.Remove, target.TypeName, cancellationToken);
        if (!isAuthor && !canRemove)
            throw new SparkRowLevelAccessDeniedException($"Moderation/{objectTypeId}");

        if (await GetRemovalAsync(target.Id, cancellationToken) is not { } removal)
            return null;
        return new ModerationRemovalStatement
        {
            TargetId = removal.TargetId,
            TargetType = removal.TargetType,
            Ground = removal.Ground,
            Reason = removal.Reason,
            RemovedAtUtc = removal.RemovedAtUtc,
            Status = removal.Status,
            AppealText = removal.AppealText,
            AppealedAtUtc = removal.AppealedAtUtc,
            AppealDecisionReason = removal.AppealDecisionReason,
            AppealDecidedAtUtc = removal.AppealDecidedAtUtc,
            RemovedBy = canRemove ? removal.RemovedBy : null,
            AppealDecidedBy = canRemove ? removal.AppealDecidedBy : null,
            CaseId = canRemove ? removal.CaseId : null,
            CanAppeal = isAuthor && removal.Status == ModerationRemovalStatus.Removed,
        };
    }

    public async Task NoticeAsync(Guid objectTypeId, string id, ModerationNoticeInput input, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(input);
        var reporterId = currentUser.IsAuthenticated ? currentUser.Id : null;
        var ground = RequireGround(input.Ground);
        var explanation = RequireText(input.Explanation, "explanation", "Say what is wrong with this content.");
        var name = string.IsNullOrWhiteSpace(input.Name) ? null : Bounded(input.Name.Trim(), "name", MaxNameLength);
        var email = string.IsNullOrWhiteSpace(input.Email) ? null : Bounded(input.Email.Trim(), "email", MaxEmailLength);
        if (email is null && reporterId is null || email is not null && !IsPlausibleEmail(email))
            throw new SparkValidationException("Give a valid e-mail address.", "email");
        if (!input.GoodFaith)
            throw new SparkValidationException("Confirm that you report this in good faith.", "goodFaith");

        var target = await targets.ResolveAsync(objectTypeId, id);
        await permissions.EnsureAuthorizedAsync(ModerationRights.Notice, target.TypeName, cancellationToken);

        var address = httpContextAccessor.HttpContext?.Connection.RemoteIpAddress;
        var network = address is null ? null : (await ipHasher.HashAsync(address, cancellationToken)).Hash;
        var noticeId = ModerationIds.Notice(Guid.NewGuid()).Value;
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var now = UtcNow;
                var day = ModerationIds.Day(now);
                var limits = options.Value.Notices;
                await using var write = writes.Begin();
                var session = write.Session;

                await CountAsync(session, ModerationIds.NoticeTargetCounter(target.Id, day).Value, limits.MaxPerDayPerTarget, now, cancellationToken);
                if (network is not null)
                    await CountAsync(session, ModerationIds.NoticeNetworkCounter(network, day).Value, limits.MaxPerDayPerNetwork, now, cancellationToken);

                var reviewCase = await ModerationCases.OpenTargetCaseAsync(session, target, now, cancellationToken);
                reviewCase.NoticeCount++;
                reviewCase.Summary = Summary(explanation);
                await session.StoreAsync(new ModerationNotice
                {
                    TargetId = target.Id,
                    TargetType = target.TypeName,
                    CaseId = ModerationIds.FlagCase(target.Id).Value,
                    Ground = ground,
                    Explanation = explanation,
                    ReporterName = name,
                    ReporterEmail = email,
                    ReporterId = reporterId,
                    RaisedAtUtc = now,
                }, string.Empty, noticeId, cancellationToken);
                await write.NotifyAsync(ModerationDecisionDelivery.NoticeReceived, typeof(ModerationNotice), noticeId, cancellationToken: cancellationToken);
                await write.SaveAsync(cancellationToken);
                return;
            }
            catch (SparkStoreConcurrencyException) when (attempt < MaxAttempts)
            {
                // Another notice moved a counter or the case; decide again on fresh state.
            }
        }
    }

    private async Task CountAsync(ISparkSession session, string counterId, int limit, DateTime now, CancellationToken cancellationToken)
    {
        var counter = await session.LoadAsync<ModerationCounter>(counterId, cancellationToken);
        if (counter is null)
        {
            counter = new ModerationCounter();
            await session.StoreAsync(counter, string.Empty, counterId, cancellationToken);
        }
        if (counter.Count >= limit)
            throw new SparkThrottledException("Too many reports today.", now.Date.AddDays(1) - now);
        counter.Count++;
        session.SetExpiry(counter, new DateTimeOffset(now.Date.AddDays(2), TimeSpan.Zero));
    }

    /// <summary>Records who decided an open appeal and closes its case. The caller saves.</summary>
    private static async Task DecideAsync(ISparkSession session, ModerationRemoval removal, bool reinstate, string? reason, string actor, DateTime now, CancellationToken cancellationToken)
    {
        removal.AppealDecisionReason = reason;
        removal.AppealDecidedBy = actor;
        removal.AppealDecidedAtUtc = now;
        if (await session.LoadAsync<ReviewCase>(ModerationIds.AppealCase(removal.TargetId).Value, cancellationToken) is { Status: ModerationCaseStatus.Open } reviewCase)
            ModerationCases.Close(reviewCase, reinstate ? ModerationCaseStatus.Upheld : ModerationCaseStatus.Declined, reinstate ? "reinstate" : "decline", actor, now);
    }

    private static async Task ApplyReinstatementAsync(ModerationWrite write, ModerationRemoval removal, Type clrType, CancellationToken cancellationToken)
    {
        // The target may be gone (the author deleted it); the statement is reinstated all the same.
        if (await write.Session.LoadAsync(clrType, removal.TargetId, cancellationToken) is IModerationRemovable entity)
            entity.RemovedAt = null;
        removal.Status = ModerationRemovalStatus.Reinstated;
        await write.NotifyAsync(ModerationDecisionDelivery.Reinstated, typeof(ModerationRemoval), removal.Id.Value, cancellationToken: cancellationToken);
    }

    /// <summary>
    /// The prelude of a decision on a removal: <c>Remove/T</c>, and a target the caller can see or one that no
    /// longer exists (its statement stays, and an open appeal must still be decidable).
    /// </summary>
    private async Task<(string TypeName, Type ClrType)> RequireRemovableAsync(Guid objectTypeId, string id, CancellationToken cancellationToken)
    {
        var definition = modelLoader.GetEntityType(objectTypeId);
        var clrType = ModerationTargets.ResolveType(definition?.ClrType);
        if (definition is null || clrType is null || !typeof(IModerationRemovable).IsAssignableFrom(clrType) || string.IsNullOrEmpty(id))
            throw new SparkRowLevelAccessDeniedException($"Moderation/{objectTypeId}");
        await permissions.EnsureAuthorizedAsync(ModerationRights.Remove, definition.Name, cancellationToken);
        if (await targets.TryResolveAsync(objectTypeId, id) is null)
        {
            using var session = store.OpenSession();
            if (await session.LoadAsync(clrType, id, cancellationToken) is not null)
                throw new SparkRowLevelAccessDeniedException($"Moderation/{objectTypeId}");
        }
        return (definition.Name, clrType);
    }

    private static async Task<ModerationRemoval?> LoadRemovalAsync(ISparkSession session, string targetId, string typeName, CancellationToken cancellationToken)
    {
        var removal = await session.LoadAsync<ModerationRemoval>(ModerationIds.Removal(targetId).Value, cancellationToken);
        return removal is not null && removal.TargetType == typeName ? removal : null;
    }

    private string RequireGround(string? ground)
        => options.Value.EffectiveGrounds.FirstOrDefault(g => string.Equals(g, ground?.Trim(), StringComparison.OrdinalIgnoreCase))
           ?? throw new SparkValidationException("Name a known ground.", "ground");

    private static string RequireText(string? text, string field, string missing)
        => string.IsNullOrWhiteSpace(text)
            ? throw new SparkValidationException(missing, field)
            : Bounded(text.Trim(), field, MaxTextLength);

    private static string Bounded(string text, string field, int max)
        => text.Length > max ? throw new SparkValidationException($"At most {max} characters.", field) : text;

    private static string Summary(string text) => text.Length > 500 ? text[..500] : text;

    internal static bool IsPlausibleEmail(string email)
    {
        var at = email.IndexOf('@');
        if (at <= 0 || at != email.LastIndexOf('@') || email.Any(c => char.IsWhiteSpace(c) || char.IsControl(c)))
            return false;
        var domain = email[(at + 1)..];
        var dot = domain.LastIndexOf('.');
        return dot > 0 && dot < domain.Length - 1;
    }

    private string RequireUser()
        => currentUser.IsAuthenticated && currentUser.Id is { Length: > 0 } id
            ? id
            : throw new SparkAccessDeniedException("Moderation");
}

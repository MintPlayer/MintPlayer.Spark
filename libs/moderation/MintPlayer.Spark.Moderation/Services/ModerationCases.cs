using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Moderation.Indexes;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>The case of one target that flags and notices share, and its settlement.</summary>
[Register(ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAdd)]
internal sealed partial class ModerationCases
{
    [Inject] private readonly IOptions<SparkModerationOptions> options;

    /// <summary>The target's flag case, open: created, or reopened when it was decided. The caller saves.</summary>
    public static async Task<ReviewCase> OpenTargetCaseAsync(ISparkSession session, ModerationTarget target, DateTime now, CancellationToken cancellationToken)
    {
        var caseId = ModerationIds.FlagCase(target.Id).Value;
        var reviewCase = await session.LoadAsync<ReviewCase>(caseId, cancellationToken);
        if (reviewCase is null)
        {
            reviewCase = new ReviewCase { Kind = "flag", TargetId = target.Id, TargetType = target.TypeName, OpenedAtUtc = now };
            if (target.AuthorId is { } author)
                reviewCase.AccountIds.Add(author);
            await session.StoreAsync(reviewCase, string.Empty, caseId, cancellationToken);
        }
        else if (reviewCase.Status != ModerationCaseStatus.Open)
        {
            // A new report after a decision reopens the case.
            Reopen(reviewCase, now);
            reviewCase.FlagCount = 0;
            reviewCase.NoticeCount = 0;
        }
        return reviewCase;
    }

    public static void Reopen(ReviewCase reviewCase, DateTime now)
    {
        reviewCase.Status = ModerationCaseStatus.Open;
        reviewCase.Decision = null;
        reviewCase.DecidedAtUtc = null;
        reviewCase.DecidedBy = null;
        reviewCase.OpenedAtUtc = now;
    }

    public static void Close(ReviewCase reviewCase, string status, string decision, string actor, DateTime now)
    {
        reviewCase.Status = status;
        reviewCase.Decision = decision;
        reviewCase.DecidedAtUtc = now;
        reviewCase.DecidedBy = actor;
    }

    /// <summary>
    /// Upholds or declines every open flag and notice of the case, in <paramref name="write"/> (the caller saves, then
    /// recomputes the returned users' reputation).
    /// </summary>
    public async Task<IReadOnlySet<string>> SettleReportsAsync(ModerationWrite write, ReviewCase reviewCase, string status, DateTime now, CancellationToken cancellationToken)
    {
        var session = write.Session;
        var caseId = reviewCase.Id.Value;
        var users = new HashSet<string>(StringComparer.Ordinal);

        var flagIds = await session.ToListAsync(session.Query<Moderation_Flags.Result, Moderation_Flags>(ReputationLedger.IndexWait)
            .Where(f => f.CaseId == caseId && f.Status == ModerationCaseStatus.Open)
            .Select(f => f.Id)
            .Take(1024), cancellationToken);
        var flags = await session.LoadAsync<ModerationFlag>(flagIds.OfType<string>(), cancellationToken);
        var kind = status == ModerationCaseStatus.Upheld ? ReputationEventKinds.FlagUpheld : ReputationEventKinds.FlagDeclined;
        var points = options.Value.PointsFor(kind);
        foreach (var flag in flags.Values)
        {
            // Settled or withdrawn since the view was read.
            if (flag is null || flag.Status != ModerationCaseStatus.Open)
                continue;
            flag.Status = status;
            if (points == 0)
                continue;
            var eventId = ModerationIds.FlagEvent(flag.Id.Value, $"{status}-{now:yyyyMMddHHmmss}");
            // Flag outcomes are decided by a moderator, not farmed: credited at once.
            await session.StoreAsync(new ReputationEvent
            {
                UserId = flag.FlaggerId,
                Kind = kind,
                Points = points,
                TargetId = reviewCase.TargetId,
                TargetType = reviewCase.TargetType,
                CreatedAtUtc = now,
                Day = ModerationIds.Day(now),
                CreditableAfterUtc = now,
                Credited = true,
                CaseId = caseId,
            }, string.Empty, eventId.Value, cancellationToken);
            users.Add(flag.FlaggerId);
        }

        var noticeIds = await session.ToListAsync(session.Query<Moderation_Notices.Result, Moderation_Notices>(ReputationLedger.IndexWait)
            .Where(n => n.CaseId == caseId && n.Status == ModerationCaseStatus.Open)
            .Select(n => n.Id)
            .Take(1024), cancellationToken);
        var notices = await session.LoadAsync<ModerationNotice>(noticeIds.OfType<string>(), cancellationToken);
        var expiry = new DateTimeOffset(now.AddDays(options.Value.Notices.RetentionDays), TimeSpan.Zero);
        foreach (var notice in notices.Values)
        {
            if (notice is null || notice.Status != ModerationCaseStatus.Open)
                continue;
            notice.Status = status;
            // Its personal data is kept only as long as the decision can still be asked about.
            session.SetExpiry(notice, expiry);
            await write.NotifyAsync(ModerationDecisionDelivery.NoticeDecided, typeof(ModerationNotice), notice.Id.Value,
                status == ModerationCaseStatus.Upheld, cancellationToken);
        }

        return users;
    }
}

using CodeCoverage.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Cron;
using MintPlayer.Spark.Messaging.Abstractions;

namespace CodeCoverage.Feedback;

/// <summary>
/// Re-enqueues publishes whose last attempt failed transiently: the check-runs
/// of a build, and the sticky comment of a pull request. Terminal states
/// (Posted, Failed, Unavailable) are never swept.
/// <para>
/// The two are swept separately because they fail separately. The check-runs
/// filter on the queryable mirrors on Build (<see cref="Build.FeedbackState"/>),
/// since BuildFeedback is an embedded unindexed object; PullRequestFeedback is
/// its own document, so its own State is filterable. Sweeping only the former
/// would leave a failed comment stranded whenever the check-runs of the same
/// build had succeeded — which is the common case, since they are posted first.
/// </para>
/// </summary>
public partial class PublishFeedbackCronJob : ISparkCronJob
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ILogger<PublishFeedbackCronJob> logger;

    public static string CronSchedule => "*/5 * * * *";

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var dueRows = await session.ToListAsync(session.Query<Indexes.VBuild, Indexes.Builds_Overview_View>()
            .Where(b => b.FeedbackState == "Retry" && b.FeedbackNextAttemptAtUtc < now)
            .Take(32), cancellationToken);
        var due = await session.LoadDocumentsAsync<Build>(dueRows.Select(r => r.Id), cancellationToken);

        foreach (var build in due)
        {
            if (build.Id.IsEmpty) continue;
            await messageBus.BroadcastAsync(new PublishFeedbackMessage { BuildId = build.Id.Value }, cancellationToken);
        }

        if (due.Count > 0)
            logger.LogInformation("Re-enqueued {Count} check-run publish(es)", due.Count);

        var commentsRows = await session.ToListAsync(session.Query<Indexes.VPullRequestFeedback, Indexes.PullRequestFeedbacks_Overview_View>()
            .Where(f => f.State == "Retry" && f.NextAttemptAtUtc < now)
            .Take(32), cancellationToken);
        var comments = await session.LoadDocumentsAsync<PullRequestFeedback>(commentsRows.Select(r => r.Id), cancellationToken);

        foreach (var feedback in comments)
        {
            if (feedback.Id.IsEmpty) continue;
            await messageBus.BroadcastAsync(new PublishPullRequestCommentMessage { FeedbackId = feedback.Id.Value }, cancellationToken);
        }

        if (comments.Count > 0)
            logger.LogInformation("Re-enqueued {Count} coverage comment publish(es)", comments.Count);
    }
}

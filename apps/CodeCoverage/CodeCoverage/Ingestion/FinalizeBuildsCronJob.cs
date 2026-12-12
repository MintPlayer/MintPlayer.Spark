using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Cron;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Closes open builds nobody finished explicitly: ~2 minutes after the last
/// upload (debounce — the workflow's jobs are done) or 30 minutes after
/// creation (timeout — a crashed job must never wedge a build open forever).
/// Cluster-safe via Spark cron's compare-exchange claim.
/// </summary>
public partial class FinalizeBuildsCronJob : ISparkCronJob
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IForgeIntegrationResolver forges;
    [Inject] private readonly MintPlayer.Spark.Messaging.Abstractions.IMessageBus messageBus;
    [Inject] private readonly ILogger<FinalizeBuildsCronJob> logger;
    [Inject] private readonly Webhooks.CoverageWebhookQueue webhooks;

    public static string CronSchedule => "* * * * *";

    private static readonly TimeSpan DebounceAfterLastUpload = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan TimeoutAfterCreation = TimeSpan.FromMinutes(30);

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var debounceCutoff = now - DebounceAfterLastUpload;
        var timeoutCutoff = now - TimeoutAfterCreation;

        var openBuildsRows = await session.ToListAsync(session.Query<Indexes.VBuild, Indexes.Builds_Overview_View>()
            .Where(b => b.Status == "Open")
            .Where(b => b.LastUploadAtUtc < debounceCutoff || b.CreatedAtUtc < timeoutCutoff)
            .Take(128), cancellationToken);
        var openBuilds = await session.LoadDocumentsAsync<Build>(openBuildsRows.Select(r => r.Id), cancellationToken);

        if (openBuilds.Count == 0)
            return;

        // Only the builds this sweep actually finalized are announced below. A build that is
        // past the debounce but still parsing is skipped here and must stay silent too: it was
        // announced every minute until it finalized, re-running the assembler for nothing.
        var finalized = new List<Build>(openBuilds.Count);
        foreach (var build in openBuilds)
        {
            // Only debounce once every session is parsed — otherwise the commit
            // would get a partial summary; the timeout closes regardless.
            var allParsed = build.Sessions.All(s => s.ParseStatus != "Pending");
            var timedOut = build.CreatedAtUtc < timeoutCutoff;
            if (!allParsed && !timedOut)
                continue;

            var reason = timedOut && !allParsed ? "Timeout" : "Debounce";
            if (reason == "Timeout")
            {
                // A session still Pending at timeout will never parse — the
                // worker has long since retried and given up. Label it so the
                // UI and badge stop implying work is in flight.
                foreach (var pending in build.Sessions.Where(s => s.ParseStatus == "Pending"))
                {
                    pending.ParseStatus = "Failed";
                    // Say what a consumer can act on (#417). "Never parsed" is true but
                    // tells them nothing: the two causes are a worker that died
                    // mid-handler and a queue that never delivered, and the report count
                    // separates them — 0 reports means the upload itself carried nothing.
                    pending.Error = pending.RawFileNames.Length == 0
                        ? "The upload carried no report files and the session was never processed before the build timed out (30 minutes)."
                        : $"The {pending.RawFileNames.Length} uploaded report(s) were never parsed before the build timed out (30 minutes). "
                          + "The parse worker did not complete — retry the upload; re-parsing is safe and merges idempotently.";
                }
            }
            await BuildFinalizer.Finalize(session, forges, build, reason, cancellationToken, webhooks);
            logger.LogInformation("Finalized build {BuildId} ({Reason})", build.Id, reason);
            finalized.Add(build);
        }

        if (finalized.Count == 0)
            return;

        await session.SaveChangesAsync(cancellationToken);

        // After the save: an assemble/feedback message racing an unsaved
        // finalize would load a still-open build and skip. The assembler
        // publishes feedback once the commit's headline is rebuilt.
        foreach (var build in finalized)
        {
            if (build.Id.IsEmpty)
                continue;
            if (build.Commit is not null)
                await messageBus.BroadcastAsync(new AssembleCommitMessage { CommitId = build.Commit, BuildId = build.Id.Value }, cancellationToken);
            else
                await messageBus.BroadcastAsync(new Feedback.PublishFeedbackMessage { BuildId = build.Id.Value }, cancellationToken);
        }
    }
}

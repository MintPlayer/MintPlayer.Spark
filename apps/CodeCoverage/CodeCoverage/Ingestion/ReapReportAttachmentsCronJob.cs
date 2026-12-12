using CodeCoverage.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Cron;
using MintPlayer.Spark;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Deletes the uploaded coverage reports from builds finalized longer ago than
/// the retention window, keeping the build itself and everything derived from it.
/// </summary>
/// <remarks>
/// <para>
/// Raw reports are the one thing here that grows without bound and is never read
/// again. <c>ParseSessionRecipient</c> consumes them once at ingest; after that
/// every consumer — the file page, the tree, badges, the PR comment, the gate —
/// reads <c>FileCoverage</c> and the commit assembly instead. Measured on
/// production 2026-09-19: 142 MB of reports across 1,899 attachments, growing
/// ~3.8 MB a day for a single user.
/// </para>
/// <para>
/// Storage under this policy is <c>daily report bytes × window</c>, so the window
/// is the whole lever and is configurable. It is not zero by default because a
/// parser defect is usually found within days of shipping it, and until the
/// reports are gone such a fix can be replayed over the affected builds.
/// </para>
/// <para>
/// ⚠️ The <c>filelist</c> attachment is deliberately NOT reaped.
/// <c>BuildComparer</c> and <c>CommitAssembler</c> read it whenever this build is
/// a comparison or carry-forward base, which can be long after it finalized. It
/// is also the smaller half — 36 MB against 142 MB.
/// </para>
/// </remarks>
public partial class ReapReportAttachmentsCronJob : ISparkCronJob
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IRunDataFiles runData;

    private MintPlayer.Spark.Files.Storage.IFileStore files => runData.Store;
    private MintPlayer.Spark.Files.Storage.ISparkEntityFiles entityFiles => runData.Entities;
    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly ILogger<ReapReportAttachmentsCronJob> logger;

    /// <summary>04:10 UTC. Nothing is urgent about reclaiming storage, and this keeps it clear of the 03:20 GitHub reconcile.</summary>
    public static string CronSchedule => "10 4 * * *";

    /// <summary>
    /// Days a finalized build keeps its reports. <c>0</c> reaps as soon as a build
    /// is finalized; a negative value disables the sweep entirely.
    /// </summary>
    private const int DefaultRetentionDays = 7;

    /// <summary>
    /// Builds per run. Each one costs a handful of attachment deletes, and the
    /// sweep is daily against a backlog that only grows by the day's builds, so
    /// there is no need to move faster.
    /// </summary>
    private const int MaxBuildsPerRun = 256;

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var retentionDays = configuration.GetValue("Coverage:Retention:ReportAttachmentDays", DefaultRetentionDays);
        if (retentionDays < 0)
            return;

        var cutoff = DateTime.UtcNow.AddDays(-retentionDays);

        // ⚠️ Both shapes of "not reaped" have to match: a build written before
        // ReportsReapedAtUtc existed has no such field at all, and one written since
        // carries an explicit null. Production holds both for as long as any
        // pre-#420 build survives. Spark's session reads `== null` as either (#536
        // O11; on RavenDB it adds `not exists`), where RavenDB's own equality to null
        // matched the explicit null alone.
        //
        // The range on FinalizedAtUtc excludes open builds: an unfinalized build has
        // no value there, so it cannot match.
        var buildsRows = await session.ToListAsync(session.Query<Indexes.VBuild, Indexes.Builds_Overview_View>()
            .Where(b => b.FinalizedAtUtc < cutoff && b.ReportsReapedAtUtc == null)
            .Take(MaxBuildsPerRun), cancellationToken);
        var builds = await session.LoadDocumentsAsync<Build>(buildsRows.Select(r => r.Id), cancellationToken);

        if (builds.Count == 0)
            return;

        // One attachment delete is one request, and a build can carry a dozen.
        using var requestScope = session.IgnoreMaxRequests(logger: logger);

        var reapedBuilds = 0;
        var reapedAttachments = 0;

        foreach (var build in builds)
        {
            if (cancellationToken.IsCancellationRequested) break;

            try
            {
                foreach (var name in await ReportAttachmentNamesAsync(build, cancellationToken))
                {
                    await entityFiles.DeleteAsync(session, build.Id.Value, name, cancellationToken);
                    reapedAttachments++;
                }

                // Stamped even when the build carried no reports: the marker is
                // what keeps the sweep from re-reading the same builds forever,
                // since a reaped build stays in this query while a deleted
                // document would simply leave it.
                build.ReportsReapedAtUtc = DateTime.UtcNow;
                reapedBuilds++;
            }
            catch (Exception ex)
            {
                // One unreapable build must not cost the rest of the run.
                logger.LogWarning(ex, "Could not reap report attachments on {BuildId}; the other builds continue", build.Id);
            }
        }

        await session.SaveChangesAsync(cancellationToken);

        logger.LogInformation(
            "Reaped {Attachments} report attachment(s) from {Builds} build(s) finalized before {Cutoff:u}",
            reapedAttachments, reapedBuilds, cutoff);
    }

    /// <summary>
    /// The build's report objects in Files' store: every object it holds except the
    /// per-session file lists.
    /// </summary>
    /// <remarks>
    /// Listed from the store rather than read from <c>BuildSession.RawFileNames</c>,
    /// so an object that never made it into that list is still reclaimed.
    /// <see cref="UploadAttachments.IsFileList"/> compares the whole name, so a report
    /// the uploader actually called "filelist" is still a report.
    /// </remarks>
    private async Task<List<string>> ReportAttachmentNamesAsync(Build build, CancellationToken cancellationToken)
    {
        var prefix = files.EntityPrefix(build.Id.Value);
        var names = new List<string>();
        await foreach (var stored in files.ListAsync(prefix, cancellationToken))
        {
            if (stored.Key.StartsWith(prefix, StringComparison.Ordinal) && stored.Key[prefix.Length..] is { Length: > 0 } name
                && !UploadAttachments.IsFileList(name))
                names.Add(name);
        }
        return names;
    }
}

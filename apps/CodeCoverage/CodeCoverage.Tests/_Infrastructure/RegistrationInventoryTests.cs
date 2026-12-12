using MintPlayer.Spark.Testing;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using CodeCoverage.Services;
using CodeCoverage.Tests._Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Messaging.Abstractions;
using Xunit;

namespace CodeCoverage.Tests.Infrastructure;

/// <summary>
/// Every service, recipient and cron job the running app depends on is actually registered.
/// </summary>
/// <remarks>
/// <para>
/// ⚠️ <b>This exists because the registrations are source-generated PER COMPILATION, and the
/// generated entry points are <c>internal</c>.</b> <c>AddCodeCoverage()</c>,
/// <c>spark.AddRecipients()</c>, <c>AddCronJobs()</c>, <c>AddCustomActions()</c> and
/// <c>AddActions()</c> each cover the app assembly and nothing else. So the moment a type moves to
/// another project — which is exactly what M15 does — it drops off its registration <b>silently</b>:
/// the app still compiles, still starts, and still serves pages. It just stops publishing pull
/// request comments, or stops reconciling state, or stops running a cron job, with no error
/// anywhere.
/// </para>
/// <para>
/// A compiler cannot catch it, a controller test cannot catch it, and a browser cannot catch it
/// either, because the symptom is the absence of a background effect. The only thing that can is an
/// inventory asserted against a real boot — which is what this is.
/// </para>
/// <para>
/// <b>Maintenance rule:</b> when a service is deliberately removed, delete its line here in the same
/// commit. Do not delete a line to make this pass.
/// </para>
/// </remarks>
public class RegistrationInventoryTests : CoverageRavenTest
{
    /// <summary>
    /// Asserts on the service DESCRIPTORS the real composition root produced, not on instances
    /// built from them.
    /// </summary>
    /// <remarks>
    /// ⚠ <b>Deliberately not <c>GetService</c>.</b> Resolving instead of inspecting answers a
    /// different and larger question — "can this be constructed, and does everything it transitively
    /// needs work?" — which drags the messaging subscription machinery into a test about
    /// registration. That machinery then NREs on host shutdown when it was never fully started
    /// (<c>MessageSubscriptionManager.StopMessagingAsync</c>), turning a passing assertion into a
    /// failing test for a reason that has nothing to do with what is being asserted.
    /// <para>
    /// The descriptor is also the more precise instrument: the failure this guards against is a
    /// type moving to another assembly and dropping off a per-compilation generated registration.
    /// That shows up as a MISSING DESCRIPTOR, exactly, with no construction required.
    /// </para>
    /// </remarks>
    private void AssertRegistered(params Type[] serviceTypes)
    {
        using var store = GetDocumentStore();

        // ⚠ The outer factory is NOT disposed here, and that is not an oversight.
        // WithWebHostBuilder returns a second factory that shares the parent's logger provider, so
        // disposing both tears the same EventLog down twice and the second attempt throws
        // ObjectDisposedException from inside the logging pipeline - a failure with no relation to
        // what is being asserted. The outer factory is never built (nothing touches its Services),
        // so it owns nothing that needs releasing.
        var factory = new CoverageWebAppFactory(store.AsSparkTestDatabase());

        IServiceCollection? captured = null;
        using var probe = factory.WithWebHostBuilder(builder =>
            builder.ConfigureServices(services => captured = services));

        // WithWebHostBuilder is lazy; touching Services runs the composition root, which is what
        // populates `captured`. The host is built but never started, so nothing begins polling.
        _ = probe.Services;

        captured.Should().NotBeNull("the composition root should have run");

        var registered = captured!.Select(descriptor => descriptor.ServiceType).ToHashSet();
        var missing = serviceTypes.Where(t => !registered.Contains(t)).Select(t => t.Name).ToList();

        missing.Should().BeEmpty(
            "live code resolves every one of these at runtime, and an unregistered one fails at the "
            + "point of use rather than at startup — silently, in a background worker nobody is watching");
    }

    /// <summary>
    /// The forge seam. If M15 moves an implementation to another assembly without re-registering
    /// it, this is what says so.
    /// </summary>
    [Fact]
    public void The_forge_services_are_registered() => AssertRegistered(
        typeof(IForgeIntegrationResolver),
        typeof(IForgeClient),
        typeof(IForgeAccessService),
        typeof(IForgeFeedbackPublisher),
        typeof(IRepositoryResolver),
        typeof(IPullRequestCommentPublisher),
        typeof(IPullRequestCommentGateway));

    /// <summary>
    /// The GitHub-specific services. Named separately from the seam above because these are the
    /// ones M15 physically relocates.
    /// </summary>
    [Fact]
    public void The_github_services_are_registered() => AssertRegistered(
        typeof(IGitHubAccessService),
        typeof(IGitHubAppReadinessService),
        // The pending-permissions notice on the Account page (merge-queue PRD O17).
        typeof(IForgeInstallationPermissions),
        // The merge queue's forge seam (merge-queue PRD M4).
        typeof(IForgeMergeQueue),
        typeof(IGitHubStateReconciler),
        typeof(IGitHubProjectCards),
        typeof(IInstallationProjects),
        typeof(IInstallationRepositories),
        typeof(IGitHubContentService),
        typeof(IGitHubDiffService),
        typeof(IGitHubUserTokenService));

    /// <summary>
    /// The app's own services, which have no forge in them but share the one generated
    /// registration method — so they fail the same way for the same reason.
    /// </summary>
    [Fact]
    public void The_application_services_are_registered() => AssertRegistered(
        typeof(IMyAccountsService),
        typeof(global::CodeCoverage.Dependencies.IRepositoryManifestScanner),
        typeof(global::CodeCoverage.Dependencies.IManifestScanScheduler),
        // The browse API's and the MCP tools' shared repository gate, and the tools' reads (plan M6). Without them every
        // /api/browse request and every codecoverage_* call fails at activation.
        typeof(IRepositoryScope),
        typeof(global::CodeCoverage.Mcp.ICoverageInsights),
        // Both finalize paths take it (#691 D34), webhooks on or off: without it neither the cron nor the recipient activates.
        typeof(global::CodeCoverage.Webhooks.CoverageWebhookQueue));

    /// <summary>
    /// Message handlers. A wire type whose handler is missing is <b>dropped silently</b> — the
    /// message is consumed and nothing happens, which is indistinguishable from a quiet queue.
    /// </summary>
    /// <remarks>
    /// ⚠️ <c>GitHubEventsRecipient</c> is the one M15 must move, and it is registered through the
    /// generated <c>internal AddRecipients()</c> over the APP assembly. Moving it without giving
    /// the new project its own builder extension stops every GitHub webhook being handled, while
    /// the endpoint keeps answering 200.
    /// </remarks>
    [Fact]
    public void The_webhook_and_ingestion_recipients_are_registered() => AssertRegistered(
        typeof(IRecipient<global::MintPlayer.Spark.Webhooks.GitHub.Messages.GitHubWebhookMessage>),
        typeof(IRecipient<global::CodeCoverage.Ingestion.ReconcileAccountMessage>),
        typeof(IRecipient<global::CodeCoverage.Ingestion.ParseSessionMessage>),
        typeof(IRecipient<global::CodeCoverage.Ingestion.FinalizeBuildMessage>),
        typeof(IRecipient<global::CodeCoverage.Ingestion.AssembleCommitMessage>),
        typeof(IRecipient<global::CodeCoverage.Feedback.PublishFeedbackMessage>),
        typeof(IRecipient<global::CodeCoverage.Feedback.PublishPullRequestCommentMessage>),
        typeof(IRecipient<global::CodeCoverage.Feedback.OpenPullRequestCommentMessage>),
        typeof(IRecipient<global::CodeCoverage.Dependencies.ScanRepositoryManifestsMessage>),
        typeof(IRecipient<global::CodeCoverage.Webhooks.CoverageBuildCompletedWebhookMessage>));

    /// <summary>
    /// The commit graph (#504). A missing deletion recipient is the dangerous one: a disconnect
    /// would queue the deletion and nothing would ever remove the private history it mirrors.
    /// The avatar resolver lives in the GitHub project, so it drops off the same way a moved
    /// GitHub service would.
    /// </summary>
    [Fact]
    public void The_commit_graph_services_are_registered() => AssertRegistered(
        typeof(global::CodeCoverage.CommitGraph.ICommitGraphSidecar),
        typeof(global::CodeCoverage.CommitGraph.ICommitGraphMirrors),
        typeof(global::CodeCoverage.CommitGraph.ICommitGraphReader),
        typeof(global::CodeCoverage.CommitGraph.ICommitGraphAvatars),
        typeof(global::CodeCoverage.CommitGraph.IForgeAvatarResolver),
        typeof(IRecipient<global::CodeCoverage.CommitGraph.FetchCommitGraphMessage>),
        typeof(IRecipient<global::CodeCoverage.CommitGraph.DeleteCommitGraphMirrorMessage>));

    /// <summary>
    /// The merge queue's saga (merge-queue PRD M5). Without its lane's recipient every step and signal would be consumed
    /// with nothing done, and a queued pull request would sit in "Rebasing" forever; without the forward from the neutral
    /// events, no label, comment, push or check would ever reach it.
    /// </summary>
    [Fact]
    public void The_merge_queue_is_registered() => AssertRegistered(
        typeof(global::CodeCoverage.MergeQueue.IGitWriterSidecar),
        typeof(global::CodeCoverage.MergeQueue.IMergeQueueEngine),
        typeof(global::CodeCoverage.WorkflowHooks.IWorkflowHook),
        typeof(IRecipient<global::CodeCoverage.MergeQueue.MergeQueueStepMessage>),
        typeof(IRecipient<global::CodeCoverage.MergeQueue.MergeQueueSignalMessage>),
        typeof(IRecipient<ForgeWebhookMessage<MergeQueueCommandIssued>>),
        typeof(IRecipient<ForgeWebhookMessage<PullRequestClosed>>),
        typeof(IRecipient<ForgeWebhookMessage<CiRunCompleted>>),
        typeof(IRecipient<ForgeWebhookMessage<CommitChecksChanged>>),
        typeof(IRecipient<ForgeWebhookMessage<PullRequestReviewed>>));

    /// <summary>
    /// Backports and their regeneration (#570 M6). Without the step recipient a backport that needs regenerating never
    /// opens its pull request; without the run forward it waits for the poll alone.
    /// </summary>
    [Fact]
    public void Backports_and_their_regeneration_are_registered() => AssertRegistered(
        typeof(global::CodeCoverage.PackageVersioning.IBackportRegenerationEngine),
        typeof(IRecipient<global::CodeCoverage.PackageVersioning.BackportMessage>),
        typeof(IRecipient<global::CodeCoverage.PackageVersioning.BackportRegenerationStepMessage>),
        typeof(IRecipient<ForgeWebhookMessage<CiRunCompleted>>));

    /// <summary>
    /// Releases (segment P) and automatic ones (docs/automatic_releases_PRD.md). Without the check's recipient or the two
    /// that wake it, a green commit is never released, and nothing says so.
    /// </summary>
    [Fact]
    public void Releases_are_registered() => AssertRegistered(
        typeof(global::CodeCoverage.PackageVersioning.ILinePromotions),
        typeof(IRecipient<global::CodeCoverage.PackageVersioning.ReleaseMessage>),
        typeof(IRecipient<global::CodeCoverage.PackageVersioning.AutomaticReleaseMessage>),
        typeof(IRecipient<ForgeWebhookMessage<BranchCommitPushed>>),
        typeof(IRecipient<ForgeWebhookMessage<ReleaseWorkflowRunCompleted>>));

    /// <summary>
    /// FormatRepository and LintRepository (#657 M4). Without the step recipient a run is dispatched and never opens its
    /// pull request; without the run forward it waits for the poll alone.
    /// </summary>
    [Fact]
    public void Format_runs_are_registered() => AssertRegistered(
        typeof(global::CodeCoverage.Formatting.IFormatRunEngine),
        typeof(IRecipient<global::CodeCoverage.Formatting.FormatRunStepMessage>),
        typeof(IRecipient<ForgeWebhookMessage<CiRunCompleted>>));

    /// <summary>
    /// The checks a repository has seen, the options of the merge queue's exclusion lists (merge-queue PRD §11). Without
    /// the recorder or its recipients the pickers stay empty with no error; without the scheduler the nightly backfill
    /// silently stops, since the reconciles take it as optional.
    /// </summary>
    [Fact]
    public void The_known_checks_are_registered() => AssertRegistered(
        typeof(global::CodeCoverage.MergeQueue.IKnownChecksRecorder),
        typeof(global::CodeCoverage.MergeQueue.IKnownChecksScheduler),
        typeof(IRecipient<ForgeWebhookMessage<CheckReported>>),
        typeof(IRecipient<global::CodeCoverage.MergeQueue.RefreshKnownChecksMessage>));

    /// <summary>
    /// What the managers hear about their merge-queue rulesets (#714 Dec5, Dec11). Without the notices the queue cannot
    /// record a drift; without the bell nobody is told; without the recipient the post-deploy offer is consumed with nothing
    /// done. None of them fails loudly.
    /// </summary>
    [Fact]
    public void The_ruleset_notices_are_registered() => AssertRegistered(
        typeof(global::CodeCoverage.MergeQueue.IRulesetNotices),
        typeof(global::CodeCoverage.MergeQueue.IRulesetNoticeBell),
        typeof(IRecipient<global::CodeCoverage.MergeQueue.OfferSummaryJobMessage>));

    /// <summary>
    /// The PR size labeller (#527, M6). Without its lane's recipient every apply would be consumed with nothing done; without
    /// the GitHub seam the lane finds no forge and skips every repository, with no error either way.
    /// </summary>
    [Fact]
    public void The_pr_size_labeller_is_registered() => AssertRegistered(
        typeof(IForgeLabels),
        typeof(global::CodeCoverage.PrSize.PrSizeLabelPacing),
        typeof(IRecipient<global::CodeCoverage.PrSize.ApplyPrSizeLabelMessage>),
        typeof(IRecipient<global::CodeCoverage.PrSize.ReconcilePrSizeLabelsMessage>),
        typeof(IRecipient<global::CodeCoverage.PrSize.RemovePrSizeLabelsMessage>));

    /// <summary>
    /// Package versioning's title correction (#153, M1). Without the filter or the lane's recipient a pull request's title is
    /// never corrected; without the GitHub seam the lane finds no forge and skips. Neither fails loudly.
    /// </summary>
    [Fact]
    public void Pr_title_correction_is_registered() => AssertRegistered(
        typeof(IForgeVersioning),
        typeof(IRecipient<ForgeWebhookMessage<PullRequestDescribed>>),
        typeof(IRecipient<ForgeWebhookMessage<PullRequestTypeChosen>>),
        typeof(IRecipient<global::CodeCoverage.PackageVersioning.CorrectPrTitleMessage>));

    /// <summary>
    /// The Administrators group (#504, M5b). Without its membership provider the app still starts and the group still
    /// exists, but nobody is in it: the host metrics dashboard and the mirrors list go dark with no error.
    /// </summary>
    [Fact]
    public void The_administrators_membership_is_registered() => AssertRegistered(
        typeof(CoverageAdministrators));
}

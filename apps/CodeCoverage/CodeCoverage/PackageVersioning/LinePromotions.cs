using System.Globalization;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.MergeQueue;
using CodeCoverage.Versioning.Releases;
using CodeCoverage.Versioning.Versions;
using Microsoft.Extensions.Logging;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace CodeCoverage.PackageVersioning;

/// <summary>
/// Moves release lines to a green default-branch commit (segment P, <c>docs/release_lines_recovery_plan.md</c> §2b): the one
/// path of a <c>/release</c> comment (<see cref="ReleaseRecipient"/>) and of an automatic release
/// (<see cref="AutomaticReleaseRecipient"/>).
/// </summary>
public interface ILinePromotions
{
    Task<LinePromotion> PromoteAsync(LinePromotionRequest request, CancellationToken cancellationToken = default);
}

/// <param name="Config">The default branch's <c>versioning</c> section, with lines that are promoted.</param>
/// <param name="Green">The commit to move to, by its successful run.</param>
/// <param name="Lines">The current lines to move.</param>
/// <param name="OnlyIfChanged">Leave a line alone when nothing in its ecosystem changed (P4).</param>
/// <param name="Asked">Versions a comment asked for (P5). The recorded ones, pushed as tags, are added here.</param>
/// <param name="Actor">Who asked, for the records of <paramref name="Asked"/>; null when nobody did.</param>
public sealed record LinePromotionRequest(Repository Repository, IForgeMergeQueue Git, string DefaultBranch, VersioningConfig Config,
    ForgeWorkflowRun Green, IReadOnlyList<ReleaseLine> Lines, bool OnlyIfChanged, IReadOnlyList<VersionTag> Asked, string? Actor);

/// <summary>The writer's answer, or why it was never asked.</summary>
/// <param name="Result">Null when <paramref name="Failure"/> says why.</param>
/// <param name="Failure">A reason that may pass, as a clause without a full stop.</param>
public sealed record LinePromotion(GitWriterPromoteResult? Result, string? Failure);

/// <remarks>
/// The git writer decides and pushes (<c>PromoteService</c>): the line-only check (P1), the commit, the leased push. What
/// stays here is the push access, and the records of the versions it placed, which the line's versioning step asks about.
/// </remarks>
[Register(typeof(ILinePromotions), ServiceLifetime.Scoped)]
public sealed partial class LinePromotions : ILinePromotions
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IGitWriterSidecar writer;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly ILogger<LinePromotions> logger;

    public async Task<LinePromotion> PromoteAsync(LinePromotionRequest request, CancellationToken cancellationToken = default)
    {
        var (repository, git) = (request.Repository, request.Git);
        var pattern = request.Config.EffectiveLines ?? throw new ArgumentException("The repository has no release lines.", nameof(request));

        // P5: the asked versions, then the recorded ones still waiting for a promotion.
        var versions = request.Asked.ToList();
        var pending = (await session.LoadStartingWithAsync<ReleaseVersion>(ReleaseVersion.Prefix(repository.Id.Value), pageSize: 256, cancellationToken: cancellationToken))
            .Where(r => r.PlacedCommit is null).ToList();
        var recorded = new Dictionary<string, ReleaseVersion>(StringComparer.Ordinal);
        foreach (var record in pending.OrderBy(r => r.RecordedUtc))
            if (!versions.Any(v => v.PackageId == record.PackageId) && VersionTag.TryParse(record.Tag, out var tag))
            {
                versions.Add(tag);
                recorded[tag.Name] = record;
            }

        var push = await git.GetWriterAccessAsync(repository, null, pushesWorkflowChanges: true, cancellationToken);
        if (push.Access is not { } access)
        {
            logger.LogWarning("Release: no writer access for {Repository}: {Reason}", repository.FullName, push.RefusalReason);
            return new(null, "the App has no push access to the repository right now");
        }
        GitWriterPromoteResult result;
        try
        {
            result = await writer.VersioningPromoteAsync(new GitWriterPromoteRequest(
                repository.Provider.ToCanonicalString(), repository.GitHubId.ToString(CultureInfo.InvariantCulture), access.CloneUrl,
                new CommitGraph.SidecarCredential(access.Username, access.Password), request.DefaultBranch, request.Green.HeadSha, VersioningController.Tagger,
                [.. request.Lines.Select(l => new GitWriterPromoteLine(pattern.Format(l), l.Ecosystem, l.Major, request.OnlyIfChanged))], request.Config.ToSettings(),
                [.. versions.Select(v => new GitWriterPromoteVersion(v.PackageId, v.Version.ToString(), recorded.ContainsKey(v.Name)))]), cancellationToken);
        }
        catch (Exception ex) when (ex is GitWriterRefusedException or HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Release: the git writer failed for {Repository}", repository.FullName);
            return new(null, "the git writer was unavailable");
        }
        finally
        {
            await git.RevokeWriterAccessAsync(repository, access, CancellationToken.None);
        }

        // What the line's versioning step asks about: each tag pushed, recorded as placed on its promotion commit.
        var now = time.GetUtcNow().UtcDateTime;
        var promoted = (result.Lines ?? []).Where(l => l.Outcome == GitWriterPromoteLineResult.Promoted).ToList();
        // One request for every tag's record: a line promotes every package at once, far past the session's request cap.
        // The loads below then come from the session, which also remembers the ids it did not find.
        await session.LoadAsync<ReleaseVersion>(promoted.SelectMany(l => l.Tags ?? []).Distinct(StringComparer.Ordinal)
            .Select(name => ReleaseVersion.DocumentId(repository.Id.Value, name)), cancellationToken);
        foreach (var line in promoted)
            foreach (var name in line.Tags ?? [])
            {
                if (!VersionTag.TryParse(name, out var tag)) continue;
                // Without an actor every placed version was recorded before, by the person who pushed its tag.
                if (request.Actor is { } actor)
                    await HandTagRecipient.RecordAsync(session, repository.Id.Value, tag, actor, ReleaseVersion.FromComment, now, cancellationToken);
                if (await session.LoadAsync<ReleaseVersion>(ReleaseVersion.DocumentId(repository.Id.Value, name), cancellationToken) is { } record)
                    (record.PlacedCommit, record.PlacedUtc) = (line.Commit, now);
            }
        // A recorded version the writer could not place no longer fits (no package, or its line released past it):
        // it is reported once in the comment and forgotten, so it never holds a later release.
        foreach (var stale in result.Unplaced ?? [])
            if (recorded.GetValueOrDefault(stale.PackageId + VersionTag.Separator + stale.Version) is { } record)
                session.Delete(record);
        await session.SaveChangesAsync(cancellationToken);
        return new(result, null);
    }
}

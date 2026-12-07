using MintPlayer.Spark.Abstractions;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Indexes;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions.Storage;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Builds a commit's <see cref="CommitAssembly"/>: the max-merge of every
/// finalized build's files (measured), plus files copied from the base commit
/// when this commit's builds were partial and the file's git blob OID is the
/// same at both ends (carried). Measured always beats carried. Then stamps the
/// commit headline, the two Δ columns, and the repository promotion.
/// </summary>
[Register(typeof(ICommitAssembler), ServiceLifetime.Scoped)]
public partial class CommitAssembler : ICommitAssembler
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IRunDataFiles runData;

    private MintPlayer.Spark.Files.Storage.IFileStore files => runData.Store;
    [Inject] private readonly IBaseResolver baseResolver;
    [Inject] private readonly IForgeIntegrationResolver forges;
    [Inject] private readonly ILogger<CommitAssembler> logger;

    private const int LoadChunk = 512;
    private const int DependantLimit = 200;

    public async Task<CommitAssembly?> AssembleAsync(string commitId, CancellationToken cancellationToken = default)
    {
        using var requestScope = session.IgnoreMaxRequests(logger: logger);

        var commit = await session.LoadAsync<Commit>(commitId, cancellationToken);
        if (commit is null)
            return null;

        var repository = commit.Repository is null ? null : await session.LoadAsync<Repository>(commit.Repository, cancellationToken);

        var builds = await LoadContributingBuilds(commitId, cancellationToken);
        if (builds.Count == 0)
            return null;

        // 1. Measured: union of every contributing build, max-merged per path.
        var files = new Dictionary<string, FileCoverage>(StringComparer.Ordinal);
        foreach (var build in builds)
        {
            await foreach (var streamed in session.StreamStartingWithAsync<FileCoverage>(FileCoverage.FilesPrefix(build.Id.Value), cancellationToken))
            {
                var source = streamed.Document;
                if (files.TryGetValue(source.Path, out var target))
                {
                    CoverageMerger.MergeInto(target, source);
                }
                else
                {
                    var copy = CoverageMerger.Clone(source);
                    copy.Origin = new FileOrigin { Kind = FileOrigin.Measured, FromSha = commit.Sha, FromBuildId = build.Id.Value, OriginSha = commit.Sha };
                    files[source.Path] = copy;
                }
            }
        }
        var measuredCount = files.Count;

        // 2. The head tree as the uploaders saw it (any session's file list; OIDs unioned).
        var head = await LoadHeadFileList(builds, cancellationToken);

        var assembly = new CommitAssembly
        {
            Commit = commitId,
            Repository = commit.Repository,
            Sha = commit.Sha,
            Builds = [.. builds.Select(b => new AssemblyBuild
            {
                BuildId = b.Id.Value, CiRunId = b.CiRunId, CiRunAttempt = b.CiRunAttempt,
                Partial = b.Partial, CarryForward = b.CarryForward, DeclaredBaseSha = b.DeclaredBaseSha,
            })],
            HeadFileCount = head.Paths.Count,
            HeadHasOids = head.HasOids,
            MeasuredFiles = measuredCount,
            AssembledAtUtc = DateTime.UtcNow,
        };

        // 3. Carry-forward, only when something declared itself partial.
        var anyPartial = builds.Any(b => b.Partial);
        if (anyPartial)
            await CarryForward(commit, repository, builds, head, files, assembly, cancellationToken);

        // 4. Completeness: a full upload is complete; a partial one only when
        //    every changed file the base knew about was re-measured and the base
        //    itself was trustworthy.
        assembly.Completeness = !anyPartial || (assembly.IncompleteReasons.Count == 0 && assembly.UnmeasuredFiles == 0)
            ? CommitAssembly.Complete
            : CommitAssembly.Partial;
        if (assembly.UnmeasuredFiles > 0 && !assembly.IncompleteReasons.Contains(CommitAssembly.ReasonUnmeasuredChanges))
            assembly.IncompleteReasons.Add(CommitAssembly.ReasonUnmeasuredChanges);

        // 5. Materialize.
        await WriteAssembledFiles(commitId, files.Values, cancellationToken);
        assembly.Coverage = CoverageMerger.Summarize(files.Values);
        assembly.OldestOriginSha = await OldestOrigin(repository, files.Values, cancellationToken);
        await session.StoreAsync(assembly, CommitAssembly.DocumentId(commitId), cancellationToken);

        commit.Coverage = assembly.Coverage;
        commit.AssemblyCompleteness = assembly.Completeness;
        commit.LatestBuildId = builds[^1].Id.Value;

        Promote(commit, repository, assembly);
        await StampDeltas(commit, repository, cancellationToken);

        return assembly;
    }

    public async Task RestampDeltasAsync(string commitId, CancellationToken cancellationToken = default)
    {
        using var requestScope = session.IgnoreMaxRequests(logger: logger);

        var commit = await session.LoadAsync<Commit>(commitId, cancellationToken);
        if (commit is null)
            return;
        var repository = commit.Repository is null ? null : await session.LoadAsync<Repository>(commit.Repository, cancellationToken);
        await StampDeltas(commit, repository, cancellationToken);
    }

    /// <summary>Finalized builds of the commit, highest attempt per run, oldest finalize first.</summary>
    private async Task<List<Build>> LoadContributingBuilds(string commitId, CancellationToken cancellationToken)
    {
        // The builds' own prefix (#777): the files, flags and tree of each build are in collections of their own.
        var prefix = Build.PrefixFor(commitId);
        var loaded = new List<Build>();
        await foreach (var streamed in session.StreamStartingWithAsync<Build>(prefix, cancellationToken))
            if (streamed.Document is { } build)
                loaded.Add(build);
        return loaded
            .Where(b => !b.Id.IsEmpty && !b.Id.Value.AsSpan(prefix.Length).Contains('/'))
            .Where(b => b.Status == "Finalized")
            .GroupBy(b => b.CiRunId)
            .Select(g => g.OrderByDescending(b => b.CiRunAttempt).First())
            .OrderBy(b => b.FinalizedAtUtc ?? DateTime.MaxValue)
            .ThenBy(b => b.CiRunId)
            .ToList();
    }

    private async Task<HeadFileList> LoadHeadFileList(List<Build> builds, CancellationToken cancellationToken)
    {
        var parts = new List<string>();
        // Newest build first so its OIDs win when lists disagree (they shouldn't).
        foreach (var build in builds.AsEnumerable().Reverse())
        {
            foreach (var buildSession in build.Sessions)
            {
                var text = await BuildAttachments.ReadTextAsync(files, build, UploadAttachments.FileListName(buildSession.SessionId), cancellationToken);
                if (!string.IsNullOrWhiteSpace(text))
                    parts.Add(text);
            }
        }
        // HeadFileList keeps the first OID per path, so concatenation order = precedence.
        return HeadFileList.Parse(string.Join('\n', parts));
    }

    private async Task CarryForward(Commit commit, Repository? repository, List<Build> builds, HeadFileList head,
        Dictionary<string, FileCoverage> files, CommitAssembly assembly, CancellationToken cancellationToken)
    {
        var reasons = assembly.IncompleteReasons;

        if (builds.Any(b => !b.CarryForward))
        {
            // A crashed suite emits no report; carrying the base's numbers over
            // the hole would paint the crash green.
            reasons.Add(CommitAssembly.ReasonTestsFailed);
            return;
        }

        var declared = builds.Select(b => b.DeclaredBaseSha).Where(s => !string.IsNullOrWhiteSpace(s)).ToList();
        assembly.BaseRequestedSha = declared.FirstOrDefault();
        if (declared.Distinct(StringComparer.OrdinalIgnoreCase).Count() > 1)
            reasons.Add(CommitAssembly.ReasonBaseMismatch);

        if (repository is null)
        {
            reasons.Add(CommitAssembly.ReasonNoBase);
            return;
        }

        var resolved = await baseResolver.ResolveAsync(repository, commit, assembly.BaseRequestedSha, cancellationToken);
        assembly.BaseResolution = resolved.Mode;
        if (resolved.ResolvedSha is null)
        {
            reasons.Add(CommitAssembly.ReasonNoBase);
            return;
        }
        assembly.BaseSha = resolved.ResolvedSha;
        if (resolved.Mode == ResolvedBase.Walked)
            reasons.Add(CommitAssembly.ReasonBaseWalked);

        if (head.Count == 0)
        {
            reasons.Add(CommitAssembly.ReasonNoFileList);
            return;
        }
        var baseCommitId = Entities.Commit.DocumentId(EForgeProvider.GitHub, repository.GitHubId, resolved.ResolvedSha);
        var baseHasAssembly = await session.ExistsAsync(typeof(CommitAssembly), CommitAssembly.DocumentId(baseCommitId), cancellationToken);
        if (!baseHasAssembly && resolved.BaseBuildId is null)
        {
            reasons.Add(CommitAssembly.ReasonNoBase);
            return;
        }

        // C′: an old action build sent bare paths. GitHub's compare API can
        // still tell which files changed between base and head — unless it
        // truncated the list at 300 files, in which case the changed set is
        // unknown and nothing is carried.
        HashSet<string>? changedSinceBase = null;
        if (!head.HasOids)
        {
            changedSinceBase = await ChangedFilesViaCompare(repository, resolved.ResolvedSha, commit.Sha, cancellationToken);
            if (changedSinceBase is null)
            {
                reasons.Add(CommitAssembly.ReasonNoBlobIds);
                return;
            }
        }

        var candidates = head.Paths
            .Where(p => !files.ContainsKey(p))
            .Select(p => (Path: p, Oid: head.OidFor(p)))
            .Where(c => c.Oid is not null || changedSinceBase is not null)
            .ToList();

        var carried = 0;
        var unmeasured = 0;
        foreach (var chunk in candidates.Chunk(LoadChunk))
        {
            var ids = chunk.Select(c => baseHasAssembly
                ? CommitAssembly.FileDocumentId(baseCommitId, c.Path)
                : FileCoverage.DocumentId(resolved.BaseBuildId!, c.Path)).ToArray();
            var loaded = await session.LoadAsync<FileCoverage>(ids, cancellationToken);

            for (var i = 0; i < chunk.Length; i++)
            {
                if (!loaded.TryGetValue(ids[i], out var baseFile) || baseFile is null)
                    continue; // the base never knew this file: nothing to carry, nothing missing

                var unchanged = changedSinceBase is not null
                    ? !changedSinceBase.Contains(chunk[i].Path)
                    : baseFile.BlobOid is not null && string.Equals(baseFile.BlobOid, chunk[i].Oid, StringComparison.OrdinalIgnoreCase);
                if (!unchanged)
                {
                    unmeasured++; // changed since the base and not re-measured here
                    continue;
                }

                var copy = CoverageMerger.Clone(baseFile);
                copy.Matched = true;
                copy.BlobOid = chunk[i].Oid ?? baseFile.BlobOid;
                copy.Origin = new FileOrigin
                {
                    Kind = FileOrigin.Carried,
                    FromSha = resolved.ResolvedSha,
                    FromBuildId = baseFile.Origin?.FromBuildId ?? baseFile.BuildId,
                    OriginSha = baseFile.Origin?.OriginSha ?? resolved.ResolvedSha,
                };
                files[chunk[i].Path] = copy;
                carried++;
            }
            // One by one: Evict takes an entity, and an array is none (RavenDB ignored it and kept every base file
            // tracked; a relational store refuses it, #777).
            foreach (var baseFile in loaded.Values)
            {
                if (baseFile is not null)
                    session.Evict(baseFile);
            }
        }

        assembly.CarriedFiles = carried;
        assembly.UnmeasuredFiles = unmeasured;
    }

    /// <summary>
    /// The set of repo paths GitHub reports as changed between base and head
    /// (new and previous names of renames both count), or null when the API
    /// is unreachable or truncated the list — "unknown", never "nothing".
    /// </summary>
    private async Task<HashSet<string>?> ChangedFilesViaCompare(Repository repository, string baseSha, string headSha, CancellationToken cancellationToken)
    {
        var comparison = await forges.For(repository).CompareAsync(repository, baseSha, headSha, cancellationToken);
        if (comparison is null || comparison.Truncated)
            return null;

        var changed = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in comparison.Files)
        {
            changed.Add(HeadFileList.Unify(file.Path));
            if (file.PreviousPath is not null)
                changed.Add(HeadFileList.Unify(file.PreviousPath));
        }
        return changed;
    }

    /// <summary>Overwrites the assembled file documents and deletes the ones a previous assembly wrote that no longer exist.</summary>
    private async Task WriteAssembledFiles(string commitId, IEnumerable<FileCoverage> files, CancellationToken cancellationToken)
    {
        var prefix = CommitAssembly.FilesPrefix(commitId);
        var stale = new HashSet<string>(StringComparer.Ordinal);
        await foreach (var streamed in session.StreamStartingWithAsync<FileCoverage>(prefix, cancellationToken))
            if (streamed.Id is { } id)
                stale.Add(id);

        var tree = new BuildTreeSummary { BuildId = CommitAssembly.DocumentId(commitId) };
        foreach (var file in files)
        {
            var id = CommitAssembly.FileDocumentId(commitId, file.Path);
            stale.Remove(id);
            file.Id = Id<FileCoverage>.FromTrusted(id);
            await session.StoreAsync(file, id, cancellationToken);
            tree.Files.Add(new TreeFileSummary
            {
                Path = file.Path,
                Matched = file.Matched,
                LinesCovered = file.Lines.Count(l => l.Status != LineStatus.NotCovered),
                LinesCoverable = file.Lines.Count,
                Origin = file.Origin?.Kind,
                CarriedFromSha = file.Origin?.Kind == FileOrigin.Carried ? file.Origin.FromSha : null,
            });
        }
        foreach (var id in stale)
            session.Delete(typeof(FileCoverage), id);

        await session.StoreAsync(tree, CommitAssembly.TreeDocumentId(commitId), cancellationToken);
    }

    private async Task<string?> OldestOrigin(Repository? repository, IEnumerable<FileCoverage> files, CancellationToken cancellationToken)
    {
        var origins = files
            .Where(f => f.Origin?.Kind == FileOrigin.Carried && f.Origin.OriginSha is not null)
            .Select(f => f.Origin!.OriginSha!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (origins.Count == 0)
            return null;
        if (origins.Count == 1 || repository is null)
            return origins[0];

        var ids = origins.Select(sha => Entities.Commit.DocumentId(EForgeProvider.GitHub, repository.GitHubId, sha)).ToArray();
        var commits = await session.LoadAsync<Commit>(ids, cancellationToken);
        return commits.Values
            .Where(c => c is not null)
            .OrderBy(c => c!.Date ?? DateTimeOffset.MaxValue)
            .Select(c => c!.Sha)
            .FirstOrDefault() ?? origins[0];
    }

    /// <summary>
    /// Repo-level coverage tracks the default branch. Never a partial assembly: its total is a
    /// subset's, and the badge serves this number.
    /// </summary>
    /// <remarks>
    /// <para>
    /// ⚠️ <b>This is the only writer of <see cref="Repository.LatestCoverage"/>,</b> and therefore
    /// the single gate in front of the headline badge, the repository page and the account
    /// aggregate. Everything that must not move those has to be refused here — the document id
    /// shape does not help, because this method reads the <see cref="Repository"/> document and
    /// never looks at an id.
    /// </para>
    /// <para>
    /// <b>The two null escapes are not the same thing, and only one of them was ever a bug.</b>
    /// </para>
    /// <para>
    /// <c>LatestCoverage is null</c> is <b>deliberate and stays</b>: a repository that has never had
    /// coverage accepts any branch, so somebody who has just wired this up sees a number rather than
    /// a blank badge, until the default branch reports one. It is a first-upload courtesy that
    /// corrects itself on the next default-branch build.
    /// </para>
    /// <para>
    /// ⚠️ <c>DefaultBranch is null</c> was the defect. On an OIDC-provisioned repository that field
    /// is <em>permanently</em> null — nothing but a webhook or the installation reconciler ever
    /// writes it, and such a repository has neither — so the guard never engaged at all and the
    /// badge tracked the last complete upload on <em>any</em> branch, forever, with
    /// <c>commit.Branch</c> uploader-supplied. Fixed at the cause rather than here: the upload path
    /// now backfills the default branch from the forge. Promotion still proceeds when it is somehow
    /// still unknown, because refusing would leave the repository with no badge at all.
    /// </para>
    /// <para>
    /// Removing the first escape would buy nothing anyway: <see cref="Commit.ContributedFromFork"/>
    /// is tested first and structurally, so an untrusted upload never reaches either comparison.
    /// </para>
    /// </remarks>
    private static void Promote(Commit commit, Repository? repository, CommitAssembly assembly)
    {
        if (repository is null || assembly.Completeness != CommitAssembly.Complete)
            return;

        // Fork-contributed coverage never moves repository-level state. Structural, and first:
        // the contributor holds no credential for this repository, so nothing they supplied —
        // including the branch name the check below would read — is worth comparing.
        if (commit.ContributedFromFork)
            return;

        if (repository.LatestCoverage is not null
            && repository.DefaultBranch is not null
            && !string.Equals(commit.Branch, repository.DefaultBranch, StringComparison.Ordinal))
            return;

        repository.LatestCoverage = assembly.Coverage;
        repository.LatestCoverageSha = commit.Sha;
        repository.LatestCoverageAtUtc = DateTime.UtcNow;
    }

    private async Task StampDeltas(Commit commit, Repository? repository, CancellationToken cancellationToken)
    {
        if (repository is null)
            return;

        // The API is authoritative for the parent: older action builds sent the
        // PR base sha under this name, and a Δ against the wrong commit is worse
        // than none.
        var apiParent = await forges.For(repository).GetFirstParentAsync(repository, commit.Sha, cancellationToken);
        commit.ParentLookupAttemptedAtUtc = DateTime.UtcNow;
        if (apiParent is not null)
        {
            commit.ParentSha = apiParent;
            commit.ParentShaSource = "api";
        }

        var percent = Percent(commit.Coverage);

        // Trust the parent when GitHub confirmed it, or when the action sent it
        // for a push: the old action only ever sent a (wrong, PR-base) parent on
        // pull_request events, so an upload-sourced parent on a PR commit may
        // still be that legacy value.
        var parentTrusted = commit.ParentShaSource == "api"
            || (commit.ParentShaSource == "upload" && commit.PullRequestNumber is null);

        commit.CoverageDeltaVsParent = null;
        if (commit.ParentSha is not null && parentTrusted && percent is not null)
        {
            var parent = await session.LoadAsync<Commit>(Entities.Commit.DocumentId(EForgeProvider.GitHub, repository.GitHubId, commit.ParentSha), cancellationToken);
            commit.CoverageDeltaVsParent = Delta(percent, Percent(parent?.Coverage));
        }

        commit.CoverageDeltaVsDefaultBranch = percent is null ? null
            : Delta(percent, Percent((await NewestCompleteDefaultBranchCommit(repository, commit, cancellationToken))?.Coverage));

        await RestampDependants(commit, repository, percent, cancellationToken);
    }

    /// <summary>The default branch's newest complete commit dated at or before <paramref name="commit"/>, excluding itself.</summary>
    private async Task<Commit?> NewestCompleteDefaultBranchCommit(Repository repository, Commit commit, CancellationToken cancellationToken)
    {
        if (repository.DefaultBranch is null || commit.Date is null)
            return null;

        var date = commit.Date.Value;
        var candidatesRows = await session.ToListAsync(session.Query<VCommit, Commits_ByRepository>()
            .Where(r => r.Repository == repository.Id.Value && r.Branch == repository.DefaultBranch
                && r.CompleteCoverage && r.ContributedFromFork != true && r.Date <= date)
            .OrderByDescending(r => r.Date)
            .Take(5), cancellationToken);
        var candidates = await session.LoadDocumentsAsync<Commit>(candidatesRows.Select(r => r.Id), cancellationToken);

        return candidates.FirstOrDefault(c => !string.Equals(c.Sha, commit.Sha, StringComparison.OrdinalIgnoreCase) && c.Coverage is not null);
    }

    /// <summary>
    /// Children (ParentSha == this sha) get their vs-parent Δ from this new
    /// headline; if this is a complete default-branch commit, later commits that
    /// may now reference it get their vs-default-branch Δ recomputed.
    /// </summary>
    private async Task RestampDependants(Commit commit, Repository repository, double? percent, CancellationToken cancellationToken)
    {
        var childrenRows = await session.ToListAsync(session.Query<VCommit, Commits_ByRepository>()
            .Where(r => r.Repository == repository.Id.Value && r.ParentSha == commit.Sha && r.HasCoverage)
            .Take(DependantLimit), cancellationToken);
        var children = await session.LoadDocumentsAsync<Commit>(childrenRows.Select(r => r.Id), cancellationToken);
        foreach (var child in children)
        {
            if (string.Equals(child.Sha, commit.Sha, StringComparison.OrdinalIgnoreCase))
                continue;
            child.CoverageDeltaVsParent = Delta(Percent(child.Coverage), percent);
        }

        if (commit.ContributedFromFork
            || repository.DefaultBranch is null
            || !string.Equals(commit.Branch, repository.DefaultBranch, StringComparison.Ordinal)
            || commit.AssemblyCompleteness != CommitAssembly.Complete
            || commit.Date is null)
            return;

        var date = commit.Date.Value;
        var laterRows = await session.ToListAsync(session.Query<VCommit, Commits_ByRepository>()
            .Where(r => r.Repository == repository.Id.Value && r.HasCoverage && r.ContributedFromFork != true && r.Date > date)
            .OrderBy(r => r.Date)
            .Take(DependantLimit), cancellationToken);
        var later = await session.LoadDocumentsAsync<Commit>(laterRows.Select(r => r.Id), cancellationToken);
        foreach (var other in later)
        {
            if (string.Equals(other.Sha, commit.Sha, StringComparison.OrdinalIgnoreCase))
                continue;
            var reference = await NewestCompleteDefaultBranchCommit(repository, other, cancellationToken);
            other.CoverageDeltaVsDefaultBranch = Delta(Percent(other.Coverage), Percent(reference?.Coverage));
        }
    }

    private static double? Percent(CoverageSummary? summary)
        => summary is { LinesCoverable: > 0 } ? summary.LinesCovered * 100d / summary.LinesCoverable : null;

    private static double? Delta(double? current, double? reference)
        => current is null || reference is null ? null : current - reference;
}

using System.Linq.Expressions;
using CodeCoverage.Entities;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;

namespace CodeCoverage.Indexes;

/// <summary>
/// The queryable shape of a commit: what the grid, the badges and the history chart read.
/// </summary>
/// <remarks>
/// ⚠️ <b><see cref="Date"/> is read back from the document</b>, with its offset. A stored
/// <see cref="DateTimeOffset"/> is flattened to its UTC instant on RavenDB (ravendb#17901): measured, unstored gives
/// back <c>+02:00</c>, <c>-05:00</c> and <c>+05:30</c> exactly, stored gives back <c>…Z</c>. The view binds it to
/// <c>Commit.Date</c>, the document's own member of that name, and Spark's RavenDB rendering leaves such a member
/// unstored (#756 M8i). <c>CommitIndexShapeGuardTests</c> reads a commit's offset back through the view.
/// </remarks>
public partial class VCommit
{
    public string? Id { get; set; }

    [Reference(typeof(Repository))]
    public string? Repository { get; set; }

    public string Sha { get; set; } = string.Empty;

    public string? Branch { get; set; }

    /// <summary>
    /// <c>AuthoredAt</c> coalesced with <c>FirstSeenAtUtc</c>, so an upload-only commit — which never
    /// gets a webhook timestamp — still sorts chronologically instead of clustering at one end.
    /// </summary>
    /// <remarks>
    /// <c>Commit.Date</c> itself, a stored getter. A document written before it existed has no <c>Date</c> field;
    /// <c>M_202612061300_CommitsCarryTheirDate</c> writes it onto each of them once.
    /// </remarks>
    public DateTimeOffset? Date { get; set; }

    public int? PullRequestNumber { get; set; }

    public string? PullRequestBaseRef { get; set; }

    public string? PullRequestBaseSha { get; set; }

    public string? ParentSha { get; set; }

    /// <summary>
    /// Contributed from a fork by a caller holding no credential for this repository.
    /// </summary>
    /// <remarks>
    /// ⚠️ Indexed so that branch-keyed reads can exclude these, because they share the repository
    /// field with first-party commits and are otherwise indistinguishable to every query. The
    /// pull-request-keyed reads deliberately do <b>not</b> exclude them — a fork's coverage appearing
    /// on its own pull request is the entire feature.
    /// <para>
    /// ⚠️ <b>Every consumer must test <c>!= true</c>, never <c>!x</c> or <c>== false</c>.</b> The C#
    /// property is a non-nullable bool, which makes it tempting to assume an old document reads as
    /// false — but the index map runs over the stored JSON, and every commit written before this field
    /// existed simply has no such property. An absent field does not satisfy an equality in RavenDB,
    /// so <c>!ContributedFromFork</c> matches <b>none</b> of them.
    /// </para>
    /// <para>
    /// This was shipped wrong and caught in a browser, not by a test: the commit list, history chart,
    /// sparklines, branch list and branch badge all went empty for every pre-existing repository,
    /// while the whole .NET suite stayed green — because every fixture writes the field. The same
    /// absent-versus-null asymmetry is pinned framework-side by <c>AbsentVersusNullFieldTests</c>.
    /// </para>
    /// </remarks>
    public bool ContributedFromFork { get; set; }

    public double? CoverageDeltaVsParent { get; set; }

    public double? CoverageDeltaVsDefaultBranch { get; set; }

    /// <summary>The commit's coverage, carried by the view but never indexed.</summary>
    /// <remarks>
    /// ⚠️ A complex object in an index must be <c>FieldIndexing.No</c> and stored, or Corax fails the whole index at
    /// map time (<c>state=Error, entries=0</c>, every query 500s) after a deploy that looked clean. Spark's RavenDB
    /// rendering of a view declares every object member that way (#756 M8i); on a relational store it is a column of
    /// the SQL view.
    /// <para>
    /// ⚠️ <c>Commit.json</c> declares <c>canSort</c>, <c>canFilter</c> and <c>canListDistincts</c> false for it: an
    /// object neither sorts nor filters. <c>IsBackedByShape</c> cannot catch this: it checks the CLR shape, so it would
    /// report the column sortable and the grid would draw an arrow that 500s.
    /// </para>
    /// </remarks>
    public CoverageSummary? Coverage { get; set; }

    [IgnoreProperty]
    public bool HasCoverage { get; set; }

    [IgnoreProperty]
    public bool ParentLookupDone { get; set; }

    [IgnoreProperty]
    public bool CompleteCoverage { get; set; }
}

/// <summary>
/// Commit lists per repository, newest first, optionally only commits that have coverage.
/// </summary>
/// <remarks>
/// <para>
/// A view since #756 (M8i, PRD D7). It keeps the native index's name, so on RavenDB the deployment replaces the old
/// <c>Commits/ByRepository</c> with it, and the app waits at startup for a view new to the database: ingestion reads it
/// and writes what it finds (<c>CommitAssembler</c>, <c>BaseResolver</c>).
/// </para>
/// <para>
/// A view yields rows, never documents. A consumer that needs the commits reads the rows' ids and loads them
/// (<c>session.LoadDocumentsAsync&lt;Commit&gt;(rows.Select(r =&gt; r.Id))</c>), which returns the documents with their
/// offsets intact. It used to ask RavenDB for the documents with <c>OfType&lt;Commit&gt;()</c>.
/// </para>
/// </remarks>
[DefaultIndex]
public sealed class Commits_ByRepository : SparkView<VCommit>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VCommit>>> Map => s =>
        from commit in s.Set<Commit>()
        select new VCommit
        {
            Id = s.IdOf(commit),
            Repository = commit.Repository,
            Sha = commit.Sha,
            Branch = commit.Branch,
            Date = commit.Date,
            PullRequestNumber = commit.PullRequestNumber,
            PullRequestBaseRef = commit.PullRequestBaseRef,
            PullRequestBaseSha = commit.PullRequestBaseSha,
            ParentSha = commit.ParentSha,
            ContributedFromFork = commit.ContributedFromFork,
            CoverageDeltaVsParent = commit.CoverageDeltaVsParent,
            CoverageDeltaVsDefaultBranch = commit.CoverageDeltaVsDefaultBranch,
            Coverage = commit.Coverage,
            HasCoverage = commit.Coverage != null,
            ParentLookupDone = commit.ParentLookupAttemptedAtUtc != null,
            CompleteCoverage = commit.Coverage != null
                && (commit.AssemblyCompleteness == null || commit.AssemblyCompleteness == "Complete"),
        };
}

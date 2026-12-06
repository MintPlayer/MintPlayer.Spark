using MintPlayer.Spark.Abstractions;
namespace CodeCoverage.Entities;

/// <summary>
/// The commit-level coverage record: the union of everything every finalized
/// build of the commit measured, plus files carried over from the base commit
/// when this commit's builds were partial and the file is byte-identical (same
/// git blob OID) at both ends. Document id is CommitAssemblies/{commitId}/assembly; the
/// assembled per-file documents live under FileCoverages/{commitId}/assembly/files/{hash}
/// and the tree summary at BuildTreeSummaries/{commitId}/assembly/tree. Rebuilt from scratch on
/// every finalize of any build of the commit, so it is a pure function of the
/// builds and the base. Percentages are never stored, only counts.
/// </summary>
[IdKind(SparkIdKind.Natural)]
public partial class CommitAssembly
{
    public const string Complete = "Complete";
    public const string Partial = "Partial";

    public const string ReasonNoBase = "noBase";
    public const string ReasonBaseWalked = "baseWalked";
    public const string ReasonBaseMismatch = "baseMismatch";
    public const string ReasonNoFileList = "noFileList";
    public const string ReasonNoBlobIds = "noBlobIds";
    public const string ReasonTestsFailed = "testsFailed";
    public const string ReasonUnmeasuredChanges = "unmeasuredChanges";

    /// <summary>Document id of this assembly, <c>CommitAssemblies/{commitId}/assembly</c>.</summary>
    public Id<CommitAssembly> Id { get; set; }

    /// <summary>Document id of the commit this assembly is the coverage record of.</summary>
    public string? Commit { get; set; }

    /// <summary>Document id of the repository the commit belongs to.</summary>
    public string? Repository { get; set; }

    /// <summary>The git sha of the assembled commit.</summary>
    public string Sha { get; set; } = string.Empty;

    /// <summary>The builds whose measured files were assembled — the highest attempt of every finalized run.</summary>
    public List<AssemblyBuild> Builds { get; set; } = [];

    /// <summary>The base sha the contributing builds declared (first finalized wins), or null.</summary>
    public string? BaseRequestedSha { get; set; }

    /// <summary>The commit files were actually carried from, or null when nothing could be.</summary>
    public string? BaseSha { get; set; }

    /// <summary>How the base was found: exact | mergeBase | walked | none.</summary>
    public string? BaseResolution { get; set; }

    /// <summary>Number of files in the commit's repository file list, the universe carry-forward matched against.</summary>
    public int HeadFileCount { get; set; }

    /// <summary>True when the uploader's file list carried git blob OIDs; without them nothing can be carried from the base.</summary>
    public bool HeadHasOids { get; set; }

    /// <summary>Number of files measured by this commit's own builds.</summary>
    public int MeasuredFiles { get; set; }

    /// <summary>Number of files copied unchanged from the base commit because their blob OID matched.</summary>
    public int CarriedFiles { get; set; }

    /// <summary>
    /// Files the base knew that changed since (OID differs) and no build of this
    /// commit re-measured — the only files whose absence makes the number wrong.
    /// Files the base never knew about are not counted: a new file always lives
    /// in a project that is affected by definition.
    /// </summary>
    public int UnmeasuredFiles { get; set; }

    /// <summary>The assembled line and branch totals over measured plus carried files; this is the commit's headline number.</summary>
    public CoverageSummary Coverage { get; set; } = new();

    /// <summary><see cref="Complete"/> or <see cref="Partial"/>.</summary>
    public string Completeness { get; set; } = Partial;

    /// <summary>Why the assembly is partial, as reason codes such as <c>noBase</c>, <c>testsFailed</c> or <c>unmeasuredChanges</c>; empty when complete.</summary>
    public List<string> IncompleteReasons { get; set; } = [];

    /// <summary>Of all carried files, the sha the oldest one was originally measured at; null when nothing was carried.</summary>
    public string? OldestOriginSha { get; set; }

    /// <summary>When this assembly was last rebuilt (UTC); every finalize of any build of the commit rebuilds it.</summary>
    public DateTime AssembledAtUtc { get; set; }

    /// <summary>What every assembly id starts with: its collection, as a relational store requires of a natural id (#777).</summary>
    public const string Prefix = "CommitAssemblies/";

    public static string DocumentId(string commitId) => $"{Prefix}{commitId}/assembly";

    /// <summary>The prefix of the assembled file ids, in <see cref="FileCoverage"/>'s collection.</summary>
    public static string FilesPrefix(string commitId) => FileCoverage.FilesPrefix(DocumentId(commitId));

    public static string FileDocumentId(string commitId, string normalizedPath)
        => $"{FilesPrefix(commitId)}{FileCoverage.PathHash(normalizedPath)}";

    /// <summary>The assembly's tree summary, in <see cref="BuildTreeSummary"/>'s collection.</summary>
    public static string TreeDocumentId(string commitId) => BuildTreeSummary.DocumentId(DocumentId(commitId));
}

public class AssemblyBuild
{
    /// <summary>Document id of the finalized build that contributed measured files to the assembly.</summary>
    public string BuildId { get; set; } = string.Empty;
    /// <summary>The GitHub Actions workflow run id of that build.</summary>
    public long CiRunId { get; set; }
    /// <summary>The attempt number of that workflow run; only the highest attempt per run is assembled.</summary>
    public int CiRunAttempt { get; set; }
    /// <summary>True when the build declared it measured only a subset of the workspace.</summary>
    public bool Partial { get; set; }
    /// <summary>True when the build's tests succeeded, so unmeasured files may be carried from the base.</summary>
    public bool CarryForward { get; set; }
    /// <summary>The base sha the build's affected-computation ran against, when declared.</summary>
    public string? DeclaredBaseSha { get; set; }
}

/// <summary>Where an assembled file's coverage came from.</summary>
public class FileOrigin
{
    public const string Measured = "Measured";
    public const string Carried = "Carried";

    /// <summary><see cref="Measured"/> on this commit, or <see cref="Carried"/> from the base.</summary>
    public string Kind { get; set; } = Measured;

    /// <summary>The commit this copy was taken from: the commit itself when measured, the base when carried.</summary>
    public string? FromSha { get; set; }

    /// <summary>The build that measured it (on this commit or, when carried, on some earlier one).</summary>
    public string? FromBuildId { get; set; }

    /// <summary>The commit at which the file was last actually measured — survives any number of carry hops.</summary>
    public string? OriginSha { get; set; }
}

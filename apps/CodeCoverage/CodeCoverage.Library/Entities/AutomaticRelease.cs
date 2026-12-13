using MintPlayer.Spark.Abstractions;

namespace CodeCoverage.Entities;

/// <summary>
/// What the app keeps about a repository whose release lines are promoted by themselves
/// (<c>versioning.lines.trigger: each-commit</c>, docs/automatic_releases_PRD.md D5): which workflow it follows, how far it
/// got, and what it still has to settle or to say.
/// </summary>
/// <remarks>
/// It exists only while the setting is on. Loaded by id, so the <c>workflow_run</c> webhook's filter is one point load, and
/// listed by <see cref="Prefix"/> for the hourly check, so no index is needed.
/// </remarks>
[IdKind(SparkIdKind.Natural)]
public partial class AutomaticRelease
{
    public Id<AutomaticRelease> Id { get; set; }

    /// <summary>The repository's document id.</summary>
    public string Repository { get; set; } = string.Empty;

    /// <summary><c>versioning.lines.workflow</c>, the file whose success marks a commit green.</summary>
    public string Workflow { get; set; } = string.Empty;

    /// <summary>The newest green commit the check reached a verdict on: promoted, refused or nothing to do.</summary>
    public string? HandledCommit { get; set; }

    /// <summary>The green commit whose promotion failed for a reason that may pass, and whose failure was told (D10).</summary>
    public string? FailedCommit { get; set; }

    /// <summary>The promotions whose release run has not finished (D9).</summary>
    public List<AutomaticReleasePromotion> Promotions { get; set; } = [];

    /// <summary>What was decided but not posted yet, so a rate limit or a restart in between loses no word of it.</summary>
    public List<AutomaticReleaseReport> Reports { get; set; } = [];

    public const string Prefix = "AutomaticReleases/";

    /// <summary><c>Repositories/github/1</c> becomes <c>AutomaticReleases/github/1</c>.</summary>
    public static string DocumentId(string repositoryId) => Prefix + MergeQueue.RepositorySuffix(repositoryId);

    /// <summary>
    /// Whether a finished run of <paramref name="workflowPath"/> on <paramref name="branch"/> is one to look at: the
    /// followed workflow, on the default branch or on a line whose release run is awaited.
    /// </summary>
    /// <param name="workflowPath">The forge's path of the file, <c>.github/workflows/release.yml</c>, with or without an <c>@ref</c>.</param>
    public bool Follows(string workflowPath, string branch, string? defaultBranch)
    {
        var path = workflowPath.Split('@', 2)[0];
        return path[(path.LastIndexOf('/') + 1)..] == Workflow && (branch == defaultBranch || Promotions.Any(p => p.Branch == branch));
    }
}

/// <summary>A line moved by an automatic release, until its release run finished.</summary>
public class AutomaticReleasePromotion
{
    /// <summary>The release line's branch.</summary>
    public string Branch { get; set; } = string.Empty;

    /// <summary>The promotion commit, which the release run builds.</summary>
    public string Commit { get; set; } = string.Empty;

    /// <summary>The default-branch commit it carries, whose pull request hears about the run.</summary>
    public string Source { get; set; } = string.Empty;

    public DateTime AtUtc { get; set; }
}

/// <summary>One comment to post.</summary>
public class AutomaticReleaseReport
{
    /// <summary>The default-branch commit it is about: the comment goes on its merged pull request.</summary>
    public string Commit { get; set; } = string.Empty;

    public string Text { get; set; } = string.Empty;

    /// <summary>Something went wrong, so a commit without a pull request gets the comment itself (D8).</summary>
    public bool Trouble { get; set; }
}

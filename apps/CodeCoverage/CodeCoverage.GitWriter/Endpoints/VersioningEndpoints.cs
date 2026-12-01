using CodeCoverage.Git;
using CodeCoverage.Git.Backports;
using CodeCoverage.Git.MergeQueue;
using CodeCoverage.GitWriter.Jobs;
using CodeCoverage.GitWriter.Jobs.Dependencies;
using CodeCoverage.Versioning.Graph;
using CodeCoverage.Versioning.Releases;
using CodeCoverage.Versioning.Validation;
using CodeCoverage.Versioning.Versions;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

namespace CodeCoverage.GitWriter.Endpoints;

/// <summary><c>POST /jobs/versioning/run</c>: one server-host versioning run (#153 M6).</summary>
internal sealed partial class GitWriterVersioningRunEndpoint : IPostEndpoint<VersioningRunRequestWire>
{
    public const int MaxIgnore = 64;
    public const int MaxGroups = 64;
    public const int MaxAnchorLength = 256;
    public const string BranchMajorRule = "null, or a major between 0 and 999999";
    public const string RunRule = "null, or a workflow run's page: https://<host>/<owner>/<repo>/actions/runs/<id>";
    public const string ManifestRule ="a release manifest: version 1, a commit id of 40 lowercase hex characters and well-formed packages";
    public static readonly string SettingsRule = $"at most {MaxIgnore} ignore globs, {MaxGroups} named groups of package patterns and "
        + $"{Limits.MaxPackagesPerRun} anchors by package id, every glob at most {Limits.MaxGlobLength} characters";

    public static string Path => "/jobs/versioning/run";

    [Inject] private readonly VersioningRunService runs;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningRunRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningRunRequestWire>(context.Request.Body, context.Request.ContentLength, Limits.MaxManifestBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Limits.MaxManifestBytes));

    public override async Task<IResult> HandleAsync(VersioningRunRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.Branch), "branch", MergeQueueWireRules.BranchRule) is not { } branch
            || refusal.Check(WireValidation.Branch(request.DefaultBranch), "defaultBranch", MergeQueueWireRules.BranchRule) is not { } defaultBranch
            || !refusal.Check(request.BranchMajor is null or (>= 0 and <= 999_999), "branchMajor", BranchMajorRule)
            || refusal.Check(Tagger(request.Tagger), "tagger", MergeQueueWireRules.IdentityRule) is not { } tagger
            || refusal.Check(Settings(request.Settings), "settings", SettingsRule) is not { } settings
            || refusal.Check(request.Manifest is { } manifest && manifest.Validate().Count == 0 ? manifest : null, "manifest", ManifestRule) is not { } valid
            || !refusal.Check(request.Run is null || Identifiers.IsRunUrl(request.Run), "run", RunRule))
            return refusal.Result();

        // #568 D1: the line is read from the branch here, never taken from the app, as the major of a release branch is checked.
        if (!refusal.Check(LineOf(settings, branch, defaultBranch, out var line), "branch", LineRule)) return refusal.Result();
        var run = new ReleaseRunRequest(valid, settings, branch == defaultBranch, request.BranchMajor, request.Run) { Line = line };
        return Results.Json(await runs.RunAsync(new VersioningRunJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, branch, defaultBranch, tagger, run,
            request.PlanOnly)), GitWriterHost.Json);
    }

    public const string LineRule = "the default branch, or a release line of versioning.lines when lines are on";

    /// <summary>The release line of <paramref name="branch"/> when lines are on (#568 D1); false for a branch that is neither it nor the default.</summary>
    internal static bool LineOf(VersioningSettings settings, string branch, string defaultBranch, out ReleaseLine? line)
    {
        line = null;
        return settings.Lines is not { } lines || branch == defaultBranch || lines.TryMatch(branch, out line);
    }

    private static GitIdentity? Tagger(IdentityWire? wire)
        => wire is not null && MergeQueueWireRules.IsIdentity(wire.Name, wire.Email) ? new GitIdentity(wire.Name!, wire.Email!) : null;

    /// <summary>The engine's settings, every glob compiled once so a malformed one is a 400 here rather than a failed job.</summary>
    internal static VersioningSettings? Settings(VersioningSettingsWire? wire)
    {
        if (wire is null) return new VersioningSettings();
        var ignore = wire.Ignore ?? [.. VersioningSettings.DefaultIgnore];
        var groups = wire.Groups ?? [];
        var anchors = wire.Anchors ?? [];
        var releaseBranches = wire.ReleaseBranches is { Count: > 0 } patterns ? patterns : [.. ReleaseBranches.Default];
        if (ignore.Count > MaxIgnore || groups.Count > MaxGroups || anchors.Count > Limits.MaxPackagesPerRun) return null;
        if (releaseBranches.Count > VersioningConfig.MaxReleaseBranches || !releaseBranches.All(VersioningConfig.IsBranchPattern)) return null;
        if (!ignore.All(IsGlob)) return null;
        if (!groups.All(g => g is { Name.Length: > 0 and <= 100, Packages.Count: > 0 and <= Limits.MaxPackagesPerRun } && g.Packages.All(IsPattern))) return null;
        if (groups.Select(g => g.Name).Distinct(StringComparer.Ordinal).Count() != groups.Count) return null;
        if (!anchors.All(a => Identifiers.IsPackageId(a.Key) && a.Value is { Length: > 0 and <= MaxAnchorLength } && !a.Value.Any(char.IsControl))) return null;
        var pins = wire.PrereleasePins ?? [];
        // A pin's value is checked by its JSON converter: only a label, stable or upstream deserializes.
        if (pins.Count > Limits.MaxPackagesPerRun || !pins.Keys.All(Identifiers.IsPackageId)) return null;
        ReleaseLinePattern? lines = null;
        if (wire.Lines is { } linesWire && (lines = ReleaseLinePattern.TryParse(linesWire.Text, out _)) is null) return null;
        var linePins = wire.LinePins ?? [];
        if (linePins.Count > Limits.MaxPackagesPerRun || !linePins.All(p => Identifiers.IsPackageId(p.Key) && Ecosystems.IsName(p.Value))) return null;
        var packageInputs = wire.PackageInputs ?? [];
        if (packageInputs.Count > Limits.MaxPackagesPerRun || !packageInputs.All(p => Identifiers.IsPackageId(p.Key)
            && p.Value is { Count: <= VersioningConfig.MaxPackageInputs } paths && paths.All(VersioningConfig.IsInputPath))) return null;
        var linePrerelease = wire.LinePrerelease ?? [];
        if (linePrerelease.Count > VersioningConfig.MaxLinePrerelease
            || !linePrerelease.All(p => ReleaseLine.TryParse(p.Key)?.ToString() == p.Key)) return null;
        var include = wire.ChangelogInclude ?? [];
        if (!include.All(t => t is not null && VersioningChangelogConfig.Includable.Contains(t))) return null;
        return new VersioningSettings
        {
            Ignore = ignore,
            Groups = groups.Select(g => new LockstepGroup(g.Name!, g.Packages!)).ToList(),
            Anchors = new Dictionary<string, string>(anchors, StringComparer.Ordinal),
            ReleaseBranches = releaseBranches,
            Prerelease = wire.Prerelease,
            PrereleasePins = new Dictionary<string, Versioning.Versions.PrereleasePin>(pins, StringComparer.Ordinal),
            Lines = lines,
            LinePins = new Dictionary<string, string>(linePins, StringComparer.Ordinal),
            PackageInputs = packageInputs.ToDictionary(p => p.Key, p => (IReadOnlyList<string>)p.Value, StringComparer.Ordinal),
            LinePrerelease = new Dictionary<string, Versioning.Versions.PrereleasePin>(linePrerelease, StringComparer.Ordinal),
            ChangelogInclude = include.ToHashSet(StringComparer.Ordinal),
        };
    }

    private static bool IsGlob(string? glob)
    {
        try
        {
            return glob is not null && new Versioning.Graph.PathGlob(glob) is not null;
        }
        catch (GraphException)
        {
            return false;
        }
    }

    /// <summary>A package pattern of a group (D13): a package id, with <c>*</c> and <c>?</c> standing in for any characters.</summary>
    private static bool IsPattern(string? pattern)
        => pattern is { Length: > 0 } && pattern.Length <= Limits.MaxGlobLength && !pattern.Any(c => char.IsControl(c) || char.IsWhiteSpace(c));
}

/// <summary><c>POST /jobs/versioning/plan</c>: would a run release anything on this commit? (#153 M11, D3 trigger B)</summary>
internal sealed partial class GitWriterVersioningPlanEndpoint : IPostEndpoint<VersioningPlanRequestWire>
{
    public static string Path => "/jobs/versioning/plan";

    public const string PromotedRule = "only a release line's plan, with lines on, can be planned as promoted";

    [Inject] private readonly VersioningRunService runs;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningPlanRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningPlanRequestWire>(context.Request.Body, context.Request.ContentLength, Limits.MaxManifestBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Limits.MaxManifestBytes));

    public override async Task<IResult> HandleAsync(VersioningPlanRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.Branch), "branch", MergeQueueWireRules.BranchRule) is not { } branch
            || refusal.Check(WireValidation.Branch(request.DefaultBranch), "defaultBranch", MergeQueueWireRules.BranchRule) is not { } defaultBranch
            || refusal.Check(WireValidation.ObjectId(request.Commit), "commit", WireValidation.ShaRule) is not { } commit
            || !refusal.Check(request.BranchMajor is null or (>= 0 and <= 999_999), "branchMajor", GitWriterVersioningRunEndpoint.BranchMajorRule)
            || refusal.Check(GitWriterVersioningRunEndpoint.Settings(request.Settings), "settings", GitWriterVersioningRunEndpoint.SettingsRule) is not { } settings)
            return refusal.Result();
        if (!refusal.Check(GitWriterVersioningRunEndpoint.LineOf(settings, branch, defaultBranch, out var line), "branch", GitWriterVersioningRunEndpoint.LineRule))
            return refusal.Result();
        if (!refusal.Check(!request.Promoted || line is not null, "promoted", PromotedRule))
            return refusal.Result();

        return Results.Json(await runs.PlanAsync(new VersioningPlanJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, branch, defaultBranch, commit,
            request.BranchMajor, settings) { Line = line, Notes = request.Notes, Promoted = request.Promoted }), GitWriterHost.Json);
    }
}

/// <summary><c>POST /jobs/versioning/ecosystems</c>: the ecosystems a pull request touches (#570 M8b, PRD D5).</summary>
internal sealed partial class GitWriterVersioningEcosystemsEndpoint : IPostEndpoint<VersioningEcosystemsRequestWire>
{
    public static string Path => "/jobs/versioning/ecosystems";

    [Inject] private readonly VersioningRunService runs;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningEcosystemsRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningEcosystemsRequestWire>(context.Request.Body, context.Request.ContentLength, Body.SmallBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Body.SmallBytes));

    public override async Task<IResult> HandleAsync(VersioningEcosystemsRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.BaseBranch), "baseBranch", MergeQueueWireRules.BranchRule) is not { } baseBranch
            || refusal.Check(WireValidation.HeadRef(request.HeadRef), "headRef", WireValidation.HeadRefRule) is not { } headRef
            || refusal.Check(WireValidation.ObjectId(request.HeadSha), "headSha", WireValidation.ShaRule) is not { } headSha
            || refusal.Check(GitWriterVersioningRunEndpoint.Settings(request.Settings), "settings", GitWriterVersioningRunEndpoint.SettingsRule) is not { } settings)
            return refusal.Result();

        return Results.Json(await runs.EcosystemsAsync(new VersioningEcosystemsJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, baseBranch,
            headRef, headSha, settings)), GitWriterHost.Json);
    }
}

/// <summary><c>POST /jobs/versioning/onboarding</c>: the onboarding pull request's commit (#153 D17).</summary>
internal sealed partial class GitWriterVersioningOnboardingEndpoint : IPostEndpoint<VersioningOnboardingWire>
{
    public const int MaxFiles = 256;
    public const int MaxFileBytes = 256 * 1024;
    public const long MaxBodyBytes = 16L * 1024 * 1024;
    public static readonly string FilesRule = $"1 to {MaxFiles} distinct files of at most {MaxFileBytes / 1024} KiB text, no deletions; every path "
        + "printable ASCII without spaces, quotes, backslashes, empty, . or .. components, nothing under .git, no .gitmodules or .gitattributes, "
        + "and under .github only .github/workflows/*.yml or *.yaml";

    public static string Path => "/jobs/versioning/onboarding";

    [Inject] private readonly WriterService writer;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningOnboardingWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningOnboardingWire>(context.Request.Body, context.Request.ContentLength, MaxBodyBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(MaxBodyBytes));

    public override async Task<IResult> HandleAsync(VersioningOnboardingWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (DependencyFields.Job(refusal, request, options.Value.AllowInsecureHttp) is not { } job
            || DependencyFields.Commit(refusal, request) is not { } commit
            || refusal.Check(Files(request.Files), "files", FilesRule) is not { } files)
            return refusal.Result();
        return Results.Json(await writer.VersioningOnboardingAsync(job, commit, files), GitWriterHost.Json);
    }

    internal static List<(string Path, string? Content)>? Files(List<DependencyFileWire>? wires)
    {
        if (wires is not { Count: > 0 and <= MaxFiles }) return null;
        var list = new List<(string Path, string? Content)>();
        foreach (var wire in wires)
        {
            if (wire is not { Path: { } path, Content: { Length: <= MaxFileBytes } content, Delete: false } || !IsPath(path)
                || list.Any(f => f.Path.Equals(path, StringComparison.OrdinalIgnoreCase)))
                return null;
            list.Add((path, content));
        }
        return list;
    }

    /// <summary>The patch validator's writable path; under <c>.github</c> only a workflow file, which the token's
    /// <c>workflows</c> permission covers.</summary>
    internal static bool IsPath(string path)
        => PatchValidator.IsWritablePath(path)
            && (!PatchValidator.IsUnderGitHub(path)
                || path.StartsWith(".github/workflows/", StringComparison.Ordinal) && path.Count(c => c == '/') == 2
                    && (path.EndsWith(".yml", StringComparison.Ordinal) || path.EndsWith(".yaml", StringComparison.Ordinal)));
}

/// <summary><c>POST /jobs/versioning/backport</c>: apply a merged pull request to release branches (#153 M10, D10).</summary>
internal sealed partial class GitWriterVersioningBackportEndpoint : IPostEndpoint<VersioningBackportRequestWire>
{
    public const int MaxTargets = 10;
    public const int MaxSubjects = 250;
    public const int MaxTitle = 256;
    public const string HeadPrefix = "backport/";
    public const string PullRequestRule = "a pull request number above 0";
    public static readonly string TitleRule = $"1 to {MaxTitle} characters, no control characters";
    public static readonly string SubjectsRule = $"at most {MaxSubjects} commit subjects of 1 to {MaxTitle} characters, no control characters";
    public static readonly string TargetsRule = $"1 to {MaxTargets} targets with distinct branches and heads, none the source branch, every head a branch under {HeadPrefix}, "
        + $"each autoResolve list valid ({WireValidation.AutoResolveEntriesRule}) and each regeneratedPaths list too ({WireValidation.RegeneratedPathsRule})";

    public static string Path => "/jobs/versioning/backport";

    [Inject] private readonly BackportService backports;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningBackportRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningBackportRequestWire>(context.Request.Body, context.Request.ContentLength, Body.SmallBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Body.SmallBytes));

    public override async Task<IResult> HandleAsync(VersioningBackportRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.SourceBranch), "sourceBranch", MergeQueueWireRules.BranchRule) is not { } source
            || refusal.Check(WireValidation.ObjectId(request.Commit), "commit", WireValidation.ShaRule) is not { } commit
            || !refusal.Check(request.PullRequest > 0, "pullRequest", PullRequestRule)
            || refusal.Check(IsLine(request.Title) ? request.Title : null, "title", TitleRule) is not { } title
            || refusal.Check(request.Subjects is null or { Count: <= MaxSubjects } && (request.Subjects ?? []).All(IsLine) ? request.Subjects ?? [] : null, "subjects", SubjectsRule) is not { } subjects
            || refusal.Check(Committer(request.Committer), "committer", MergeQueueWireRules.IdentityRule) is not { } committer
            || refusal.Check(Targets(request.Targets, source), "targets", TargetsRule) is not { } targets
            || refusal.Check(Markers(request.Markers), "markers", MarkersRule) is not { } markers)
            return refusal.Result();

        return Results.Json(await backports.RunAsync(new BackportJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, source, commit, request.PullRequest,
            title, subjects, committer, targets, markers)), GitWriterHost.Json);
    }

    public const int MaxMarkerPackages = 50;
    public static readonly string MarkersRule = $"disable naming only {string.Join(", ", PlatformMarkerOptions.KindNames)}; at most {MaxMarkerPackages} packages, "
        + "each a package name or pattern of letters, digits, @ / . _ - and *";

    internal static PlatformMarkerOptions? Markers(BackportMarkersWire? wire)
    {
        if (wire is null) return new PlatformMarkerOptions([], []);
        var disable = wire.Disable ?? [];
        var packages = wire.Packages ?? [];
        if (disable.Count > PlatformMarkerOptions.KindNames.Count || !disable.All(k => k is not null && PlatformMarkerOptions.KindNames.Contains(k))) return null;
        if (packages.Count > MaxMarkerPackages || !packages.All(p => p is not null && PlatformMarkerOptions.PackagePattern.IsMatch(p))) return null;
        return new PlatformMarkerOptions([.. disable], [.. packages]);
    }

    private static bool IsLine(string? value) => value is { Length: > 0 and <= MaxTitle } && !value.Any(char.IsControl);

    private static GitIdentity? Committer(IdentityWire? wire)
        => wire is not null && MergeQueueWireRules.IsIdentity(wire.Name, wire.Email) ? new GitIdentity(wire.Name!, wire.Email!) : null;

    internal static List<BackportTarget>? Targets(List<BackportTargetWire>? wires, string source)
    {
        if (wires is not { Count: > 0 and <= MaxTargets }) return null;
        var targets = new List<BackportTarget>();
        foreach (var wire in wires)
        {
            if (WireValidation.Branch(wire.Branch) is not { } branch || WireValidation.Branch(wire.Head) is not { } head) return null;
            if (branch == source || !head.StartsWith(HeadPrefix, StringComparison.Ordinal) || head.Length == HeadPrefix.Length) return null;
            if (WireValidation.Rules(wire.AutoResolve) is not { } rules) return null;
            if (WireValidation.Globs(wire.RegeneratedPaths) is not { } globs) return null;
            targets.Add(new BackportTarget(branch, head, rules, wire.Draft, globs));
        }
        var distinct = targets.Select(t => t.Branch).Concat(targets.Select(t => t.Head)).Distinct(StringComparer.Ordinal).Count() == targets.Count * 2;
        return distinct ? targets : null;
    }
}

/// <summary><c>POST /jobs/versioning/backport/trial</c>: the backport a merge would start, tried with nothing pushed (segment G).</summary>
internal sealed partial class GitWriterVersioningBackportTrialEndpoint : IPostEndpoint<VersioningBackportTrialRequestWire>
{
    public static readonly string TargetsRule = $"1 to {GitWriterVersioningBackportEndpoint.MaxTargets} targets with distinct branches, "
        + $"each autoResolve list valid ({WireValidation.AutoResolveEntriesRule}) and each regeneratedPaths list too ({WireValidation.RegeneratedPathsRule})";

    public static string Path => "/jobs/versioning/backport/trial";

    [Inject] private readonly BackportService backports;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningBackportTrialRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningBackportTrialRequestWire>(context.Request.Body, context.Request.ContentLength, Body.SmallBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Body.SmallBytes));

    public override async Task<IResult> HandleAsync(VersioningBackportTrialRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.HeadRef(request.HeadRef), "headRef", WireValidation.HeadRefRule) is not { } headRef
            || refusal.Check(WireValidation.ObjectId(request.Base), "base", WireValidation.ShaRule) is not { } @base
            || refusal.Check(WireValidation.ObjectId(request.Commit), "commit", WireValidation.ShaRule) is not { } commit
            || refusal.Check(Targets(request.Targets), "targets", TargetsRule) is not { } targets
            || refusal.Check(GitWriterVersioningBackportEndpoint.Markers(request.Markers), "markers", GitWriterVersioningBackportEndpoint.MarkersRule) is not { } markers)
            return refusal.Result();

        return Results.Json(await backports.TrialAsync(new BackportTrialJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, headRef, @base, commit,
            targets, markers)), GitWriterHost.Json);
    }

    internal static List<BackportTrialTarget>? Targets(List<BackportTrialTargetWire>? wires)
    {
        if (wires is not { Count: > 0 and <= GitWriterVersioningBackportEndpoint.MaxTargets }) return null;
        var targets = new List<BackportTrialTarget>();
        foreach (var wire in wires)
        {
            if (WireValidation.Branch(wire.Branch) is not { } branch) return null;
            if (WireValidation.Rules(wire.AutoResolve) is not { } rules) return null;
            if (WireValidation.Globs(wire.RegeneratedPaths) is not { } globs) return null;
            targets.Add(new BackportTrialTarget(branch, rules, globs));
        }
        return targets.Select(t => t.Branch).Distinct(StringComparer.Ordinal).Count() == targets.Count ? targets : null;
    }
}

/// <summary><c>POST /jobs/versioning/hand-tag</c>: a person's new version tag, checked against the tag it follows (segment P, P5; segment T).</summary>
internal sealed partial class GitWriterVersioningHandTagEndpoint : IPostEndpoint<HandTagRequestWire>
{
    public const string TagRule = "a version tag <id>/v<version>";

    /// <summary>Every line of the repository, past ones included (segment T), so more than a promotion's.</summary>
    public const int MaxLines = 50;
    public static readonly string LinesRule = $"1 to {MaxLines} lines with distinct branches, each with an ecosystem of lower-case letters and digits and a major from 0 to {GitWriterVersioningPromoteEndpoint.MaxMajor}";

    public static string Path => "/jobs/versioning/hand-tag";

    [Inject] private readonly PromoteService promotions;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<HandTagRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<HandTagRequestWire>(context.Request.Body, context.Request.ContentLength, Body.SmallBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Body.SmallBytes));

    public override async Task<IResult> HandleAsync(HandTagRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(VersionTag.TryParse(request.Tag, out var parsed) && parsed.Name == request.Tag ? parsed : null, "tag", TagRule) is not { } tag
            || refusal.Check(WireValidation.ObjectId(request.TagObject), "tagObject", WireValidation.ShaRule) is not { } tagObject
            || refusal.Check(GitWriterVersioningPromoteEndpoint.Lines(request.Lines, "", MaxLines), "lines", LinesRule) is not { } lines
            || refusal.Check(GitWriterVersioningRunEndpoint.Settings(request.Settings), "settings", GitWriterVersioningRunEndpoint.SettingsRule) is not { } settings)
            return refusal.Result();

        return Results.Json(await promotions.CheckHandTagAsync(new HandTagJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, tag, tagObject, lines, request.Promotes, settings)),
            GitWriterHost.Json);
    }
}

/// <summary><c>POST /jobs/versioning/backfill</c>: tag the versions a repository declared before onboarding (#638 D5-D8).</summary>
internal sealed partial class GitWriterVersioningBackfillEndpoint : IPostEndpoint<VersioningBackfillRequestWire>
{
    public static string Path => "/jobs/versioning/backfill";

    [Inject] private readonly VersioningRunService runs;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningBackfillRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningBackfillRequestWire>(context.Request.Body, context.Request.ContentLength, Body.SmallBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Body.SmallBytes));

    public override async Task<IResult> HandleAsync(VersioningBackfillRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.DefaultBranch), "defaultBranch", MergeQueueWireRules.BranchRule) is not { } defaultBranch
            || refusal.Check(request.Tagger is { } t && MergeQueueWireRules.IsIdentity(t.Name, t.Email) ? new GitIdentity(t.Name!, t.Email!) : null,
                "tagger", MergeQueueWireRules.IdentityRule) is not { } tagger
            || refusal.Check(GitWriterVersioningRunEndpoint.Settings(request.Settings), "settings", GitWriterVersioningRunEndpoint.SettingsRule) is not { } settings
            || refusal.Check(Move(request.Move), "move", MoveRule) is not { } move)
            return refusal.Result();

        return Results.Json(await runs.BackfillAsync(new VersioningBackfillJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, defaultBranch, tagger, settings,
            request.PlanOnly, move)), GitWriterHost.Json);
    }

    public static readonly string MoveRule = $"null, or at most {Limits.MaxPackagesPerRun} distinct version tags <id>/v<version>";

    private static HashSet<string>? Move(List<string>? names)
    {
        if (names is null) return [];
        if (names.Count > Limits.MaxPackagesPerRun || names.Any(n => n is null || !VersionTag.TryParse(n, out var tag) || tag.Name != n)) return null;
        var set = names.ToHashSet(StringComparer.Ordinal);
        return set.Count == names.Count ? set : null;
    }
}

/// <summary><c>POST /jobs/versioning/promote</c>: move release lines to a green default-branch commit (segment P).</summary>
internal sealed partial class GitWriterVersioningPromoteEndpoint : IPostEndpoint<VersioningPromoteRequestWire>
{
    public const int MaxLines = 10;
    public const int MaxEcosystemLength = 32;
    public const int MaxMajor = 9999;
    public static readonly string LinesRule = $"1 to {MaxLines} lines with distinct branches, none the default branch, each with an ecosystem of lower-case letters and digits and a major from 0 to {MaxMajor}";

    public static string Path => "/jobs/versioning/promote";

    [Inject] private readonly PromoteService promotions;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningPromoteRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningPromoteRequestWire>(context.Request.Body, context.Request.ContentLength, Body.SmallBytes, context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure) => new(Refusal.Body(Body.SmallBytes));

    public override async Task<IResult> HandleAsync(VersioningPromoteRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.DefaultBranch), "defaultBranch", MergeQueueWireRules.BranchRule) is not { } defaultBranch
            || refusal.Check(WireValidation.ObjectId(request.Commit), "commit", WireValidation.ShaRule) is not { } commit
            || refusal.Check(request.Committer is { } c && MergeQueueWireRules.IsIdentity(c.Name, c.Email) ? new GitIdentity(c.Name!, c.Email!) : null,
                "committer", MergeQueueWireRules.IdentityRule) is not { } committer
            || refusal.Check(Lines(request.Lines, defaultBranch), "lines", LinesRule) is not { } lines
            || refusal.Check(GitWriterVersioningRunEndpoint.Settings(request.Settings), "settings", GitWriterVersioningRunEndpoint.SettingsRule) is not { } settings
            || refusal.Check(Versions(request.Versions), "versions", VersionsRule) is not { } versions)
            return refusal.Result();

        return Results.Json(await promotions.RunAsync(new PromoteJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, defaultBranch, commit, committer,
            lines, settings, versions,
            request.Versions?.Where(v => v.Recorded).Select(v => v.PackageId + VersionTag.Separator + v.Version).ToHashSet(StringComparer.Ordinal) ?? [])),
            GitWriterHost.Json);
    }

    public const int MaxVersions = 20;
    public static readonly string VersionsRule = $"at most {MaxVersions} distinct package ids with a version each, as tags <id>/v<version>";

    /// <summary>The requested versions as tags; null for more than <see cref="MaxVersions"/>, a malformed one or a package twice.</summary>
    internal static List<VersionTag>? Versions(List<PromoteVersionWire>? wires)
    {
        if (wires is null) return [];
        if (wires.Count > MaxVersions) return null;
        var tags = new List<VersionTag>();
        foreach (var wire in wires)
        {
            if (wire.PackageId is null || wire.Version is null || !VersionTag.TryParse(wire.PackageId + VersionTag.Separator + wire.Version, out var tag)
                || tag.PackageId != wire.PackageId || tag.Version.ToString() != wire.Version)
                return null;
            tags.Add(tag);
        }
        return tags.Select(t => t.PackageId).Distinct(StringComparer.Ordinal).Count() == tags.Count ? tags : null;
    }

    internal static List<PromoteLine>? Lines(List<PromoteLineWire>? wires, string defaultBranch, int maxLines = MaxLines)
    {
        if (wires is null || wires.Count == 0 || wires.Count > maxLines) return null;
        var lines = new List<PromoteLine>();
        foreach (var wire in wires)
        {
            if (WireValidation.Branch(wire.Branch) is not { } branch || branch == defaultBranch) return null;
            if (wire.Ecosystem is not { Length: > 0 and <= MaxEcosystemLength } ecosystem || !ecosystem.All(ch => char.IsAsciiLetterLower(ch) || char.IsAsciiDigit(ch))) return null;
            if (wire.Major is < 0 or > MaxMajor) return null;
            lines.Add(new PromoteLine(branch, ecosystem, wire.Major, wire.OnlyIfChanged));
        }
        return lines.Select(l => l.Branch).Distinct(StringComparer.Ordinal).Count() == lines.Count ? lines : null;
    }
}

/// <summary><c>POST /jobs/versioning/backport/regenerated</c>: the line's regenerate patch folded into a backport (#570 M6, D9).</summary>
internal sealed partial class GitWriterVersioningBackportRegeneratedEndpoint : IPostEndpoint<VersioningBackportRegeneratedRequestWire>
{
    public static string Path => "/jobs/versioning/backport/regenerated";
    public static readonly string HeadRule = $"a branch under {GitWriterVersioningBackportEndpoint.HeadPrefix}";

    [Inject] private readonly BackportService backports;
    [Inject] private readonly IOptions<GitWriterOptions> options;

    protected override async ValueTask<VersioningBackportRegeneratedRequestWire?> BindRequestAsync(HttpContext context)
        => await Body.ReadAsync<VersioningBackportRegeneratedRequestWire>(context.Request.Body, context.Request.ContentLength,
            Body.PatchBytes(options.Value.MaxPatchBytes), context.RequestAborted);

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure)
        => new(Refusal.Body(Body.PatchBytes(options.Value.MaxPatchBytes)));

    public override async Task<IResult> HandleAsync(VersioningBackportRegeneratedRequestWire request, CancellationToken cancellationToken)
    {
        var refusal = new Refusal();
        if (!refusal.Check(WireValidation.IsRepo(request.Provider, request.RepoId), "repoId", WireValidation.RepoRule)
            || refusal.Check(WireValidation.RemoteUrl(request.CloneUrl, options.Value.AllowInsecureHttp), "cloneUrl", WireValidation.RemoteUrlRule) is not { } cloneUrl
            || refusal.Check(WireValidation.Credential(request.Credential), "credential", WireValidation.CredentialRule) is not { } credential
            || refusal.Check(WireValidation.Branch(request.Head) is { } h && h.StartsWith(GitWriterVersioningBackportEndpoint.HeadPrefix, StringComparison.Ordinal)
                && h.Length > GitWriterVersioningBackportEndpoint.HeadPrefix.Length ? h : null, "head", HeadRule) is not { } head
            || refusal.Check(WireValidation.ObjectId(request.ExpectedSha), "expectedSha", WireValidation.ShaRule) is not { } expected
            || refusal.Check(GitWriterPublishEndpoint.Patch(request.Patch), "patch", "base64, or empty for no patch") is not { } patch
            || refusal.Check(WireValidation.Globs(request.RegeneratedPaths), "regeneratedPaths", WireValidation.RegeneratedPathsRule) is not { } globs
            || refusal.Check(request.Committer is { } c && MergeQueueWireRules.IsIdentity(c.Name, c.Email) ? new GitIdentity(c.Name!, c.Email!) : null,
                "committer", MergeQueueWireRules.IdentityRule) is not { } committer)
            return refusal.Result();

        return Results.Json(await backports.RegeneratedAsync(new BackportRegeneratedJob($"{request.Provider}/{request.RepoId}", cloneUrl, credential, head, expected,
            patch, globs, committer)), GitWriterHost.Json);
    }
}

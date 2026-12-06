using CodeCoverage.Entities;
using CodeCoverage.Feedback;
using CodeCoverage.Forge;
using CodeCoverage.LookupReferences;
using CodeCoverage.MergeQueue;
using CodeCoverage.Onboarding;
using CodeCoverage.PackageVersioning;
using CodeCoverage.Tests.Dependencies.Lifecycle;
using CodeCoverage.Tests.MergeQueue;
using CodeCoverage.Tests.PackageVersioning;
using CodeCoverage.Tests.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Raven.Client.Documents;
using Xunit;

namespace CodeCoverage.Tests.Onboarding;

/// <summary>
/// #571 M10c (coverage_backport_PRD D3): the chooser's one pull request on <c>mintplayer/onboarding</c>, opened on the default
/// branch's head and rebuilt on every new head while it is open.
/// </summary>
public class OnboardingServiceTests : CoverageRavenTest
{
    private const long RepoId = 5710;
    private const string Head = "5710571057105710571057105710571057105710";
    private const string NextHead = "5711571157115711571157115711571157115711";

    private const string Csproj = "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <PropertyGroup>\n    <TargetFramework>net11.0</TargetFramework>\n"
        + "    <PackageId>Acme.Tools</PackageId>\n    <Version>11.2.0</Version>\n  </PropertyGroup>\n</Project>\n";

    private sealed record Harness(IOnboardingService Service, FakeGitWriter Writer, FakeForgeDependencyUpdates Pulls, ScriptedDiffService Forge, FakeForgeMergeQueue Queue,
        FakeForgeVersioning Versioning, RecordingMessageBus Bus, Raven.Client.Documents.Session.IAsyncDocumentSession Session, IVersioningOnboardingService Seeds);

    private sealed class Offline : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => throw new HttpRequestException("offline");
    }

    private static Harness Create(IDocumentStore store, ScriptedDiffService? forge = null, FakeForgeDependencyUpdates? pulls = null)
    {
        forge ??= Repository(Head);
        pulls ??= new FakeForgeDependencyUpdates();
        var queue = new FakeForgeMergeQueue();
        queue.BranchHeads["main"] = forge.Trees["main"].CommitSha;
        queue.BranchHeads["release/6.0"] = "6060606060606060606060606060606060606060";
        var writer = new FakeGitWriter();
        var versioning = new FakeForgeVersioning();
        var bus = new RecordingMessageBus();
        var session = store.OpenAsyncSession();

        var services = new ServiceCollection();
        services.AddLogging(l => l.SetMinimumLevel(LogLevel.None));
        services.AddCoverageSession(session);
        services.AddSingleton<MintPlayer.Spark.Messaging.Abstractions.IMessageBus>(bus);
        services.AddSingleton<IForgeIntegration>(forge);
        services.AddSingleton<IForgeIntegrationResolver>(forge);
        services.AddSingleton<IForgeMergeQueue>(queue);
        services.AddSingleton<IForgeDependencyUpdates>(pulls);
        services.AddSingleton<IForgeVersioning>(versioning);
        services.AddSingleton<IGitWriterSidecar>(writer);
        services.AddSingleton(TimeProvider.System);
        services.AddHttpClient(Microsoft.Extensions.Options.Options.DefaultName).ConfigurePrimaryHttpMessageHandler(() => new Offline());
        services.AddScoped<IVersioningOnboardingService, VersioningOnboardingService>();
        services.AddScoped<IOnboardingService, OnboardingService>();
        var provider = services.BuildServiceProvider();
        return new Harness(provider.GetRequiredService<IOnboardingService>(), writer, pulls, forge, queue, versioning, bus, session,
            provider.GetRequiredService<IVersioningOnboardingService>());
    }

    /// <summary>A .NET repository with coverage.yml at <paramref name="head"/>.</summary>
    private static ScriptedDiffService Repository(string head, ScriptedDiffService? forge = null)
    {
        forge ??= new ScriptedDiffService();
        forge.Trees["main"] = new ForgeTree(head, "tree-" + head[..4], [new ForgeTreeEntry("src/Tools/Tools.csproj", Csproj.Length), new ForgeTreeEntry("coverage.yml", 30)], false);
        forge.Files[$"{head}/src/Tools/Tools.csproj"] = Csproj;
        forge.Files[$"{head}/{CoverageYml.FileName}"] = "gate:\n  patchTarget: 80\n";
        return forge;
    }

    private static async Task<Repository> SeedRepositoryAsync(IDocumentStore store)
    {
        var repository = new Repository { GitHubId = RepoId, Name = "tools", FullName = "acme/tools", OwnerLogin = "acme", DefaultBranch = "main" };
        using var seed = store.OpenAsyncSession();
        await seed.StoreAsync(repository, CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId));
        await seed.SaveChangesAsync();
        return repository;
    }

    private static async Task<VersioningOnboardingState> StateAsync(IDocumentStore store, Repository repository)
    {
        using var read = store.OpenAsyncSession();
        return (await read.LoadAsync<VersioningOnboardingState>(VersioningOnboardingState.ForRepository(repository.Id.Value)))!;
    }

    [Fact]
    public async Task D3_one_pull_request_on_the_onboarding_branch_carries_every_picked_feature()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var h = Create(store);

        var outcome = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines, EOnboardingFeature.DependencyUpdates }, []);

        outcome.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, outcome.Note);
        var push = h.Writer.Requests("onboarding").Single();
        push.ExpectedSha.Should().Be(Head);
        push.Message.Should().Be(OnboardingPlanner.Title);
        push.Files!.Select(f => f.Path).Should().Contain("coverage.yml").And.Contain(".github/workflows/dependency-lookup.yml");
        var created = h.Pulls.Created.Single();
        (created.Head, created.Base, created.Title).Should().Be((OnboardingPlanner.Branch, "main", OnboardingPlanner.Title));
        created.Body.Should().Contain("release/dotnet-6.x");

        var state = await StateAsync(store, repository);
        state.PullRequestNumber.Should().Be(outcome.PullRequest);
        state.BaseSha.Should().Be(Head);
        state.Features.Should().BeEquivalentTo([EOnboardingFeature.ReleaseLines, EOnboardingFeature.Versioning, EOnboardingFeature.DependencyUpdates]);
        state.OnMerge.Should().Equal([EOnboardingFeature.DependencyUpdates]);
        state.Renames.Select(r => $"{r.From} -> {r.To}").Should().Equal(["release/6.0 -> release/dotnet-6.x"]);
        state.Cuts.Should().Equal(["release/dotnet-11.x"], "the current line has no branch (docs/onboarding_line_cuts_PRD.md D1)");
        h.Versioning.Branches.Should().BeEmpty("lines are created at the merge, from the commit that carries their triggers (D3)");
        state.Seeds.Select(s => $"{s.PackageId}@{s.Version}").Should().Equal(["Acme.Tools@11.2.0"]);
        h.Queue.RevokedTokens.Should().HaveCount(1, "the push credential is ended after the push");
    }

    [Fact]
    public async Task D3_a_new_default_branch_head_rebuilds_the_open_pull_request_and_the_same_head_does_nothing()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var pulls = new FakeForgeDependencyUpdates();
        var forge = Repository(Head);
        var opened = await Create(store, forge, pulls).Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.MergeQueue }, []);

        var same = Create(store, forge, pulls);
        (await same.Service.RebuildAsync(repository)).Outcome.Should().Be(VersioningOnboardingOutcome.Nothing);
        same.Writer.Requests("onboarding").Should().BeEmpty();

        Repository(NextHead, forge);
        var moved = Create(store, forge, pulls);
        (await moved.Service.RebuildAsync(repository)).Outcome.Should().Be(VersioningOnboardingOutcome.Opened);
        moved.Writer.Requests("onboarding").Single().ExpectedSha.Should().Be(NextHead);
        pulls.Created.Should().HaveCount(1, "the open pull request is updated, not opened again");
        pulls.Updated.Single().Number.Should().Be(opened.PullRequest!.Value);
        (await StateAsync(store, repository)).BaseSha.Should().Be(NextHead);
    }

    [Fact]
    public async Task Item615_the_form_starts_from_the_repository_plus_an_open_pull_requests_features_and_drops_a_closed_ones()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var pulls = new FakeForgeDependencyUpdates();
        var forge = Repository(Head);
        forge.Files[$"{Head}/{CoverageYml.FileName}"] = "versioning: {}\n";
        var h = Create(store, forge, pulls);
        // Only coverage.yml has anything.
        (await h.Service.CurrentFeaturesAsync(repository)).Should().BeEquivalentTo([EOnboardingFeature.Versioning]);

        // The open pull request's choice counts.
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.MergeQueue }, []);
        (await Create(store, forge, pulls).Service.CurrentFeaturesAsync(repository))
            .Should().BeEquivalentTo([EOnboardingFeature.Versioning, EOnboardingFeature.MergeQueue]);

        // A closed pull request applied nothing.
        await pulls.ClosePullRequestAsync(repository, opened.PullRequest!.Value);
        (await Create(store, forge, pulls).Service.CurrentFeaturesAsync(repository))
            .Should().BeEquivalentTo([EOnboardingFeature.Versioning]);
    }

    [Fact]
    public async Task D3_a_closed_pull_request_is_not_rebuilt()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var pulls = new FakeForgeDependencyUpdates();
        var forge = Repository(Head);
        var opened = await Create(store, forge, pulls).Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.MergeQueue }, []);
        await pulls.ClosePullRequestAsync(repository, opened.PullRequest!.Value);

        Repository(NextHead, forge);
        var moved = Create(store, forge, pulls);
        (await moved.Service.RebuildAsync(repository)).Outcome.Should().Be(VersioningOnboardingOutcome.Nothing);
        moved.Writer.Requests("onboarding").Should().BeEmpty();
    }

    [Fact]
    public async Task M10d_the_merge_switches_settings_on_renames_the_lines_and_adds_the_regenerate_workflow_to_each_line()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature>
            { EOnboardingFeature.ReleaseLines, EOnboardingFeature.MergeQueue, EOnboardingFeature.SizeLabels, EOnboardingFeature.DependencyUpdates }, []);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, opened.Note);

        // The merge: what the pull request wrote is on main now.
        h.Forge.Files[$"main/{CoverageYml.FileName}"] = "versioning:\n  lines: {}\nmergeQueue:\n  enabled: true\n  postRebaseActionName: regenerate.yml\n";
        h.Forge.Files["main/.github/workflows/regenerate.yml"] = "name: regenerate\n";
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd", []);

        var merged = await h.Service.MergedAsync(repository);

        merged.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, merged.Note);
        h.Queue.Renames.Should().Equal([("release/6.0", "release/dotnet-6.x")]);
        // docs/onboarding_line_cuts_PRD.md D1, D3: the current line is created from the merge commit.
        h.Versioning.Branches.Should().Equal([("release/dotnet-11.x", "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd")]);
        merged.Note.Should().Contain("created release/dotnet-11.x");
        var line = h.Writer.Requests("onboarding").Last();
        (line.Line, line.BaseBranch, line.ExpectedSha).Should().Be(("dotnet-6.x", "release/dotnet-6.x", "6060606060606060606060606060606060606060"));
        line.Files!.Select(f => (f.Path, f.Content)).Should().Equal([(".github/workflows/regenerate.yml", "name: regenerate\n")]);
        var pull = h.Pulls.Created.Last();
        (pull.Head, pull.Base, pull.Title).Should().Be((OnboardingPlanner.LineBranch("dotnet-6.x"), "release/dotnet-6.x", OnboardingPlanner.LineTitle));

        using (var read = store.OpenAsyncSession())
        {
            var saved = (await read.LoadAsync<Repository>(repository.Id.Value))!;
            (saved.DependencyUpdates, saved.PrSizeLabels).Should().Be((EDependencyUpdatesPolicy.Enabled, EPrSizeLabelPolicy.Enabled));
        }
        h.Bus.Of<CodeCoverage.Dependencies.Lifecycle.DependencyUpdateSignalMessage>().Should().ContainSingle();
        (await StateAsync(store, repository)).MergeHandledAt.Should().NotBeNull();

        (await h.Service.MergedAsync(repository)).Outcome.Should().Be(VersioningOnboardingOutcome.Nothing, "a merge is handled once");
        h.Queue.Renames.Should().HaveCount(1);
    }

    [Fact]
    public async Task Collisions_D9_the_preview_lists_them_and_the_merge_moves_the_ones_the_owner_chose()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        h.Forge.Files[$"main/{CoverageYml.FileName}"] = "versioning: {}\n";
        h.Writer.Backfill = request => Task.FromResult(new GitWriterBackfillResult(
            request.PlanOnly ? GitWriterBackfillResult.Planned : GitWriterBackfillResult.Tagged, null, [], ["main"], [], null, 1)
        {
            Collisions = [new GitWriterBackfillCollision("Acme.Tools/v11.1.0", "8b1472c000000000000000000000000000000000", "abc1230000000000000000000000000000000000", "main",
                request.PlanOnly ? "planned" : request.Move?.Contains("Acme.Tools/v11.1.0") == true ? GitWriterBackfillCollision.Moved : "left", null)],
        });
        var features = new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines };

        var preview = await h.Service.PreviewAsync(repository, features);

        preview.Plan!.TagCollisions.Select(c => $"{c.Name}@{c.Outcome}").Should().Equal("Acme.Tools/v11.1.0@planned");
        h.Writer.BackfillRequests.Should().ContainSingle(r => r.PlanOnly, "the preview writes nothing");

        var opened = await h.Service.OnboardAsync(repository, features, [], default, ["Acme.Tools/v11.1.0"]);
        (await StateAsync(store, repository)).MoveTags.Should().Equal(["Acme.Tools/v11.1.0"]);
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd", []);

        var merged = await h.Service.MergedAsync(repository);

        h.Writer.BackfillRequests.Last().Move.Should().Equal(["Acme.Tools/v11.1.0"]);
        h.Writer.BackfillRequests.Last().PlanOnly.Should().BeFalse();
        merged.Note.Should().Contain("moved 1 tag(s) onto their earliest occurrence");
    }

    /// <summary>The Tools #56 case (2026-11-12): an already versioned repository, every package tagged, so no seeds.</summary>
    [Fact]
    public async Task MergeBackfill_D1_a_merge_without_seeds_still_backfills_and_moves_the_chosen_tags()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        h.Forge.Files[$"main/{CoverageYml.FileName}"] = "versioning: {}\n";
        h.Pulls.RepositoryTags.Add("Acme.Tools/v11.1.0");
        h.Writer.Backfill = request => Task.FromResult(new GitWriterBackfillResult(
            request.PlanOnly ? GitWriterBackfillResult.Planned : GitWriterBackfillResult.Tagged, null, [], ["main"], [], null, 1)
        {
            Collisions = [new GitWriterBackfillCollision("Acme.Tools/v11.1.0", "8b1472c000000000000000000000000000000000", "abc1230000000000000000000000000000000000", "main",
                request.Move?.Contains("Acme.Tools/v11.1.0") == true ? GitWriterBackfillCollision.Moved : "left", null)],
        });
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines }, [], default, ["Acme.Tools/v11.1.0"]);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, opened.Note);
        (await StateAsync(store, repository)).Seeds.Should().BeEmpty("the package is tagged already");
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd", []);

        var merged = await h.Service.MergedAsync(repository);

        h.Writer.BackfillRequests.Should().ContainSingle(r => !r.PlanOnly, "D1: the merge backfills with no seeds to push")
            .Which.Move.Should().Equal(["Acme.Tools/v11.1.0"]);
        h.Writer.TagRequests.Should().BeEmpty();
        merged.Note.Should().Contain("moved 1 tag(s) onto their earliest occurrence");
    }

    /// <summary>
    /// The first versioning run may beat the merged webhook (#153 D17). It pushes the seeds, but leaves the backfill to the
    /// merge handler while the onboarding's line cuts are pending, so a version still goes on the line of its major (#638 D7).
    /// </summary>
    [Fact]
    public async Task MergeBackfill_D2_a_run_that_beats_the_webhook_leaves_the_backfill_until_after_the_cuts()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines }, []);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, opened.Note);
        (await StateAsync(store, repository)).Cuts.Should().NotBeEmpty();
        h.Forge.Files[$"main/{CoverageYml.FileName}"] = "versioning:\n  lines: {}\n";
        const string merge = "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd";
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, merge, []);
        var linesAtBackfill = new List<int>();
        h.Writer.Backfill = request =>
        {
            linesAtBackfill.Add(h.Versioning.Branches.Count);
            return Task.FromResult(new GitWriterBackfillResult(GitWriterBackfillResult.Tagged, null, [], ["main"], [], null, 1));
        };

        // The versioning run's call, before the webhook.
        (await h.Seeds.PushSeedsAsync(repository)).Should().BeTrue("the run never waits on the webhook");

        h.Writer.BackfillRequests.Should().BeEmpty("D2: the line cuts have not run yet");
        h.Writer.TagRequests.Should().ContainSingle("the seeds are pushed as before (#153 D17)");

        var merged = await h.Service.MergedAsync(repository);

        merged.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, merged.Note);
        linesAtBackfill.Should().Equal([1], "the merge handler backfills once, after the cut");
        h.Writer.TagRequests.Should().ContainSingle("the seeds are not pushed twice");
        (await StateAsync(store, repository)).BackfilledAt.Should().Be(merge);
    }

    /// <summary>A state written before #638 asked for no backfill: a deploy must not start one on its next run.</summary>
    [Fact]
    public async Task MergeBackfill_D1_a_state_from_before_the_backfill_does_not_start_one()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        h.Forge.Files[$"main/{CoverageYml.FileName}"] = "versioning: {}\n";
        await h.Session.StoreAsync(new VersioningOnboardingState
        {
            PullRequestNumber = 7, Features = [EOnboardingFeature.ReleaseLines, EOnboardingFeature.Versioning], BaseSha = Head,
        }, VersioningOnboardingState.ForRepository(repository.Id.Value));
        await h.Session.SaveChangesAsync();
        h.Versioning.PullRequest = new ForgePullRequestText(7, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd", []);

        var merged = await h.Service.MergedAsync(repository);

        merged.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, merged.Note);
        h.Writer.BackfillRequests.Should().BeEmpty("no seeds, no Backfill flag, no tags to move");
    }

    [Fact]
    public async Task Backfill_D7_the_merge_tags_the_history_after_the_line_cuts_and_seeds_only_what_it_did_not_tag()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines }, []);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, opened.Note);
        h.Forge.Files[$"main/{CoverageYml.FileName}"] = "versioning:\n  lines: {}\n";
        const string merge = "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd";
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, merge, []);
        var linesAtBackfill = -1;
        h.Writer.Backfill = request =>
        {
            linesAtBackfill = h.Versioning.Branches.Count;
            return Task.FromResult(new GitWriterBackfillResult(GitWriterBackfillResult.Tagged, null, [
                new GitWriterBackfillTag("Acme.Tools/v11.1.0", "1111111111111111111111111111111111111111", "release/dotnet-11.x", GitWriterTagResult.Created, null),
                new GitWriterBackfillTag("Acme.Tools/v11.2.0", "2222222222222222222222222222222222222222", "release/dotnet-11.x", GitWriterTagResult.Created, null),
            ], ["main", "release/dotnet-11.x"], [], null, 1));
        };

        var merged = await h.Service.MergedAsync(repository);

        merged.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, merged.Note);
        h.Writer.BackfillRequests.Should().ContainSingle();
        var backfill = h.Writer.BackfillRequests.Single();
        (backfill.DefaultBranch, backfill.PlanOnly, backfill.Settings.Lines is not null).Should().Be(("main", false, true));
        linesAtBackfill.Should().Be(1, "D7: settings, renames, cuts, then the backfill, so a version goes on the line of its major");
        h.Writer.TagRequests.Should().BeEmpty("the backfill tagged the seed's version at its earliest occurrence already");
        (await StateAsync(store, repository)).SeedCommit.Should().Be(merge, "the seeds are done");
        merged.Note.Should().Contain("tagged 2 version(s) from the history");
    }

    [Fact]
    public async Task M10d_a_settings_only_choice_applies_at_once_without_a_pull_request()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var h = Create(store);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;

        var outcome = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.SizeLabels }, []);

        outcome.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, outcome.Note);
        h.Pulls.Created.Should().BeEmpty();
        using var read = store.OpenAsyncSession();
        (await read.LoadAsync<Repository>(repository.Id.Value))!.PrSizeLabels.Should().Be(EPrSizeLabelPolicy.Enabled);
    }

    private const string MultiTarget = "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <PropertyGroup>\n    <TargetFrameworks>net10.0;net11.0</TargetFrameworks>\n"
        + "    <PackageId>Acme.Tools</PackageId>\n    <Version>11.2.0</Version>\n  </PropertyGroup>\n</Project>\n";

    /// <summary>The onboarding pull request merged: its files are on <c>main</c> at <paramref name="head"/>.</summary>
    private static void MergeInto(ScriptedDiffService forge, string head, IReadOnlyList<GitWriterFile> files)
    {
        var old = forge.Trees["main"];
        var contents = old.Entries.ToDictionary(e => e.Path, e => forge.Files[$"{old.CommitSha}/{e.Path}"], StringComparer.Ordinal);
        foreach (var file in files)
            if (file.Delete) contents.Remove(file.Path);
            else contents[file.Path] = file.Content!;
        forge.Trees["main"] = new ForgeTree(head, "tree-" + head[..4], [.. contents.Select(c => new ForgeTreeEntry(c.Key, c.Value.Length))], false);
        foreach (var (path, content) in contents)
            forge.Files[$"{head}/{path}"] = content;
    }

    [Fact]
    public async Task LineCuts_D2_D3_an_onboarded_repository_gets_its_lines_at_once_and_the_chosen_older_line_too()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var forge = Repository(Head);
        forge.Files[$"{Head}/src/Tools/Tools.csproj"] = MultiTarget;
        var features = new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines };

        // The Tools case (2026-11-12): the onboarding merged before the bot created lines.
        var first = Create(store, forge);
        var preview = await first.Service.PreviewAsync(repository, features);
        preview.Plan!.Cuts.Select(c => c.Branch).Should().Equal(["release/dotnet-11.x"]);
        preview.Plan.OfferedLines.Select(c => (c.Branch, c.TargetFramework)).Should().Equal([("release/dotnet-10.x", "net10.0")]);
        var opened = await first.Service.OnboardAsync(repository, features, []);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened);
        MergeInto(forge, NextHead, first.Writer.Requests("onboarding").Single().Files!);
        forge.Files[$"main/{CoverageYml.FileName}"] = forge.Files[$"{NextHead}/{CoverageYml.FileName}"];

        // Set up features again: nothing to change, so the lines are created now, from the head the plan read.
        var again = Create(store, forge);
        again.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, NextHead, []);
        var linesAtBackfill = new List<int>();
        again.Writer.Backfill = request =>
        {
            linesAtBackfill.Add(again.Versioning.Branches.Count);
            return Task.FromResult(new GitWriterBackfillResult(GitWriterBackfillResult.Tagged, null, [], ["main"], [], null, 1));
        };
        var outcome = await again.Service.OnboardAsync(repository, features, ["release/dotnet-10.x"]);

        outcome.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, outcome.Note);
        again.Writer.Requests("onboarding").Should().BeEmpty();
        again.Versioning.Branches.Should().Equal([("release/dotnet-11.x", NextHead), ("release/dotnet-10.x", NextHead)]);
        // #638 D8: re-running Set up features backfills the history, after the cuts.
        linesAtBackfill.Should().NotBeEmpty().And.EndWith(2);
        outcome.Note.Should().Contain("created release/dotnet-11.x").And.Contain("created release/dotnet-10.x");
    }

    /// <summary>docs/onboarding_merge_backfill_PRD.md D3: a re-run with nothing to change runs the merge's steps, in its order.</summary>
    [Fact]
    public async Task MergeBackfill_D3_a_rerun_without_a_pull_request_adds_the_line_workflows_after_the_backfill()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var forge = Repository(Head);
        var features = new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines };
        var first = Create(store, forge);
        var opened = await first.Service.OnboardAsync(repository, features, []);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, opened.Note);
        MergeInto(forge, NextHead, first.Writer.Requests("onboarding").Single().Files!);
        // The default branch names a regenerate workflow that the old line lacks.
        forge.Files[$"main/{CoverageYml.FileName}"] = forge.Files[$"{NextHead}/{CoverageYml.FileName}"]
            + "mergeQueue:\n  enabled: true\n  postRebaseActionName: regenerate.yml\n";
        forge.Files["main/.github/workflows/regenerate.yml"] = "name: regenerate\n";

        var again = Create(store, forge);
        again.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, NextHead, []);
        var workflowPullsAtBackfill = new List<int>();
        again.Writer.Backfill = request =>
        {
            if (!request.PlanOnly) workflowPullsAtBackfill.Add(again.Pulls.Created.Count);
            return Task.FromResult(new GitWriterBackfillResult(GitWriterBackfillResult.Tagged, null, [], ["main"], [], null, 1));
        };

        var outcome = await again.Service.OnboardAsync(repository, features, []);

        outcome.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, outcome.Note);
        var pull = again.Pulls.Created.Should().ContainSingle("D3: the line gets its regenerate workflow without waiting for a merge").Which;
        (pull.Head, pull.Base, pull.Title).Should().Be((OnboardingPlanner.LineBranch("dotnet-6.x"), "release/dotnet-6.x", OnboardingPlanner.LineTitle));
        again.Writer.Requests("onboarding").Single().Files!.Select(f => f.Path).Should().Equal([".github/workflows/regenerate.yml"]);
        workflowPullsAtBackfill.Should().NotBeEmpty().And.AllSatisfy(n => n.Should().Be(0), "the backfill comes before the line workflows, as on the merge");
    }

    [Fact]
    public async Task Narrowing_D15_an_older_line_cut_from_a_multi_target_commit_gets_a_pull_request_that_narrows_it()
    {
        // #638 D15: Tools #55, done by the bot: release/dotnet-10.x cut where the project targets net10.0;net11.0.
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        using (var seed = store.OpenAsyncSession())
        {
            await seed.StoreAsync(new PlatformRelease { Platform = "dotnet", Channel = "10.0", Major = 10, LatestSdk = "10.0.203", LatestVersion = "10.0.7" },
                PlatformRelease.IdFor("dotnet", "10.0"));
            await seed.SaveChangesAsync();
        }
        var forge = Repository(Head);
        forge.Files[$"{Head}/src/Tools/Tools.csproj"] = MultiTarget;
        var h = Create(store, forge);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines }, ["release/dotnet-10.x"]);
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, NextHead, []);
        // Both lines as the cut left them, at the merge commit.
        const string Source = "namespace Acme.Tools;\n#if NET11_0_OR_GREATER\npublic static class Net11 { }\n#endif\n";
        // The workflows pin the higher SDK too (SpaServices PR #110: narrowed global.json, rc left in setup-dotnet).
        const string Workflow = "      - uses: actions/setup-dotnet@v6\n        with:\n          dotnet-version: 11.0.100\n";
        foreach (var line in new[] { "release/dotnet-11.x", "release/dotnet-10.x" })
            forge.Trees[line] = new ForgeTree(NextHead, "tree-5711", [new ForgeTreeEntry("src/Tools/Tools.csproj", MultiTarget.Length), new ForgeTreeEntry("src/Tools/Net11.cs", Source.Length),
                new ForgeTreeEntry(".github/workflows/build.yml", Workflow.Length)], false);
        forge.Files[$"{NextHead}/src/Tools/Tools.csproj"] = MultiTarget;
        forge.Files[$"{NextHead}/src/Tools/Net11.cs"] = Source;
        forge.Files[$"{NextHead}/.github/workflows/build.yml"] = Workflow;

        var merged = await h.Service.MergedAsync(repository);

        var narrowing = h.Writer.Requests("onboarding").Where(r => r.Narrow).Should().ContainSingle().Which;
        (narrowing.Line, narrowing.BaseBranch, narrowing.ExpectedSha, narrowing.Message).Should().Be(("dotnet-10.x", "release/dotnet-10.x", NextHead, OnboardingPlanner.NarrowTitle));
        // In path order (#649: the narrowing's files and the conversion's are merged and sorted).
        narrowing.Files!.Select(f => (f.Path, f.Content)).Should().Equal([
            (".github/workflows/build.yml", Workflow.Replace("11.0.100", "10.0.203")),
            ("src/Tools/Tools.csproj", MultiTarget.Replace("net10.0;net11.0", "net10.0")),
        ]);
        var pull = h.Pulls.Created.Where(p => p.Base == "release/dotnet-10.x").Should().ContainSingle().Which;
        (pull.Head, pull.Title).Should().Be(("mintplayer/narrow-dotnet-10.x", OnboardingPlanner.NarrowTitle));
        pull.Body.Should().Contain("- `src/Tools/Tools.csproj`: TargetFrameworks `net10.0;net11.0` → `net10.0`")
            .And.Contain("- `src/Tools/Net11.cs:2`: `#if NET11_0_OR_GREATER`");
        h.Pulls.Created.Should().NotContain(p => p.Base == "release/dotnet-11.x", "the current line targets nothing above its major");
        var number = h.Pulls.PullRequests.Values.Single(p => p.HeadRef == "mintplayer/narrow-dotnet-10.x").Number;
        merged.Note.Should().Contain($"opened #{number} into release/dotnet-10.x to narrow it to .NET 10");
        // #649 D8: the narrowing rewrites a workflow, so its push token asks for workflows: write.
        h.Queue.WriterAccesses[^1].Workflows.Should().BeTrue();
    }

    private const string LineGlobalJson = "{ \"sdk\": { \"version\": \"10.0.203\", \"rollForward\": \"latestFeature\" } }\n";

    private const string LineWorkflow = "jobs:\n  build:\n    steps:\n    - uses: actions/checkout@v7\n    - uses: actions/setup-dotnet@v6\n      with:\n"
        + "        dotnet-version: 10.0.203\n";

    /// <summary>Seeds .NET 10's lifecycle row and onboards with <paramref name="features"/>; the onboarding pull request merged at <see cref="NextHead"/>.</summary>
    private static async Task<(Harness H, Repository Repository)> OnboardedAsync(IDocumentStore store, ScriptedDiffService forge, HashSet<EOnboardingFeature> features, string[] cuts)
    {
        await SeedRepositoryAsync(store);
        using (var seed = store.OpenAsyncSession())
        {
            await seed.StoreAsync(new PlatformRelease { Platform = "dotnet", Channel = "10.0", Major = 10, Phase = "active", LatestSdk = "10.0.203", LatestVersion = "10.0.7" },
                PlatformRelease.IdFor("dotnet", "10.0"));
            await seed.SaveChangesAsync();
        }
        var h = Create(store, forge);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        var opened = await h.Service.OnboardAsync(repository, features, cuts);
        opened.Outcome.Should().Be(VersioningOnboardingOutcome.Opened, opened.Note);
        MergeInto(forge, NextHead, h.Writer.Requests("onboarding").Single().Files!);
        forge.Files[$"main/{CoverageYml.FileName}"] = forge.Files[$"{NextHead}/{CoverageYml.FileName}"];
        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, NextHead, []);
        return (h, repository);
    }

    /// <summary>A .NET 10 line at <see cref="NextHead"/> with <paramref name="files"/>.</summary>
    private static void Line(ScriptedDiffService forge, Harness h, string branch, params (string Path, string Content)[] files)
    {
        forge.Trees[branch] = new ForgeTree(NextHead, "tree-5711", [.. files.Select(f => new ForgeTreeEntry(f.Path, f.Content.Length))], false);
        foreach (var (path, content) in files)
            forge.Files[$"{NextHead}/{path}"] = content;
        h.Queue.BranchHeads[branch] = NextHead;
    }

    /// <summary>#649 D10: SpaServices' release/dotnet-10.x was cut by an earlier run; this merge's cuts do not name it, and it is narrowed anyway.</summary>
    [Fact]
    public async Task Issue649_D10_a_supported_line_that_is_not_a_cut_is_narrowed()
    {
        using var store = GetDocumentStore();
        var forge = Repository(Head);
        forge.Files[$"{Head}/src/Tools/Tools.csproj"] = MultiTarget;
        var (h, repository) = await OnboardedAsync(store, forge, [EOnboardingFeature.ReleaseLines], []);
        (await StateAsync(store, repository)).Cuts.Should().NotContain("release/dotnet-10.x");
        Line(forge, h, "release/dotnet-11.x", ("src/Tools/Tools.csproj", MultiTarget));
        Line(forge, h, "release/dotnet-10.x", ("src/Tools/Tools.csproj", MultiTarget));

        var merged = await h.Service.MergedAsync(repository);

        var narrowing = h.Writer.Requests("onboarding").Where(r => r.Narrow).Should().ContainSingle().Which;
        (narrowing.BaseBranch, narrowing.Message).Should().Be(("release/dotnet-10.x", OnboardingPlanner.NarrowTitle));
        merged.Note.Should().Contain("into release/dotnet-10.x to narrow it to .NET 10");
        merged.HasFailures.Should().BeFalse();
    }

    /// <summary>#649 D11/D16: with "SDK from global.json", a line that needs no narrowing gets a pull request switching its setup-dotnet steps.</summary>
    [Fact]
    public async Task Issue649_D16_sdk_from_global_json_opens_a_line_pull_request_that_converts_the_pins()
    {
        using var store = GetDocumentStore();
        var forge = Repository(Head);
        var (h, repository) = await OnboardedAsync(store, forge, [EOnboardingFeature.ReleaseLines, EOnboardingFeature.SdkFromGlobalJson], ["release/dotnet-10.x"]);
        Line(forge, h, "release/dotnet-10.x", ("src/Tools/Tools.csproj", Csproj.Replace("net11.0", "net10.0")), ("global.json", LineGlobalJson),
            (".github/workflows/build.yml", LineWorkflow));

        var merged = await h.Service.MergedAsync(repository);

        var request = h.Writer.Requests("onboarding").Where(r => r.Narrow).Should().ContainSingle().Which;
        (request.BaseBranch, request.Message).Should().Be(("release/dotnet-10.x", OnboardingPlanner.SdkLineTitle));
        request.Files!.Select(f => (f.Path, f.Content)).Should().Equal([
            (".github/workflows/build.yml", LineWorkflow.Replace("dotnet-version: 10.0.203", "global-json-file: global.json")),
        ]);
        h.Queue.WriterAccesses[^1].Workflows.Should().BeTrue();
        var pull = h.Pulls.Created.Where(p => p.Base == "release/dotnet-10.x").Should().ContainSingle().Which;
        (pull.Head, pull.Title).Should().Be(("mintplayer/narrow-dotnet-10.x", OnboardingPlanner.SdkLineTitle));
        merged.Note.Should().Contain("into release/dotnet-10.x to read the SDK from global.json");
    }

    /// <summary>#651 D3: SpaServices #113, a conversion-only pull request into release/dotnet-11.x, the current line, which its
    /// own Line policy check refused. The current line takes the change by backport; only the past line gets a pull request.</summary>
    [Fact]
    public async Task Issue651_D3_the_current_line_gets_no_line_pull_request()
    {
        using var store = GetDocumentStore();
        var forge = Repository(Head);
        var (h, repository) = await OnboardedAsync(store, forge, [EOnboardingFeature.ReleaseLines, EOnboardingFeature.SdkFromGlobalJson], ["release/dotnet-10.x"]);
        // Both lines at one commit (Line() keys the files by it), each with a pinned setup-dotnet step to convert.
        foreach (var branch in new[] { "release/dotnet-11.x", "release/dotnet-10.x" })
            Line(forge, h, branch, ("src/Tools/Tools.csproj", Csproj.Replace("net11.0", "net10.0")), ("global.json", LineGlobalJson),
            (".github/workflows/build.yml", LineWorkflow));

        var merged = await h.Service.MergedAsync(repository);

        h.Writer.Requests("onboarding").Where(r => r.Narrow).Select(r => r.BaseBranch).Should().Equal(["release/dotnet-10.x"]);
        h.Pulls.Created.Should().NotContain(p => p.Base == "release/dotnet-11.x", "Line policy refuses anything but the App's backports there");
        merged.Note.Should().Contain("release/dotnet-11.x is the current line and takes this by backport: comment `/backport dotnet-11.x` on the pull request that changed `main`");
        merged.HasFailures.Should().BeFalse();
    }

    /// <summary>#649 D9: a refused line pull request leads the note and marks the outcome, instead of trailing what was applied.</summary>
    [Fact]
    public async Task Issue649_D9_a_refused_line_pull_request_is_reported_first()
    {
        using var store = GetDocumentStore();
        var forge = Repository(Head);
        var (h, repository) = await OnboardedAsync(store, forge, [EOnboardingFeature.ReleaseLines, EOnboardingFeature.SdkFromGlobalJson], ["release/dotnet-10.x"]);
        Line(forge, h, "release/dotnet-10.x", ("src/Tools/Tools.csproj", Csproj.Replace("net11.0", "net10.0")), ("global.json", LineGlobalJson),
            (".github/workflows/build.yml", LineWorkflow));
        h.Queue.WriterAccess = (_, workflows) => workflows ? new ForgePushAccess(null, "the installation has not accepted workflows: write.") : null;

        var merged = await h.Service.MergedAsync(repository);

        merged.HasFailures.Should().BeTrue();
        merged.Note.Should().StartWith("Not done: no narrowing pull request into release/dotnet-10.x: the installation has not accepted workflows: write");
        h.Pulls.Created.Should().NotContain(p => p.Base == "release/dotnet-10.x");
    }

    [Fact]
    public async Task LineCuts_D4_a_refused_line_is_noted_and_one_that_exists_counts_as_done()
    {
        using var store = GetDocumentStore();
        await SeedRepositoryAsync(store);
        var forge = Repository(Head);
        forge.Files[$"{Head}/src/Tools/Tools.csproj"] = MultiTarget;
        var h = Create(store, forge);
        var repository = (await h.Session.LoadAsync<Repository>(CodeCoverage.Entities.Repository.DocumentId(EForgeProvider.GitHub, RepoId)))!;
        var opened = await h.Service.OnboardAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.ReleaseLines }, ["release/dotnet-10.x"]);
        (await StateAsync(store, repository)).Cuts.Should().Equal(["release/dotnet-11.x", "release/dotnet-10.x"]);

        h.Versioning.PullRequest = new ForgePullRequestText(opened.PullRequest!.Value, OnboardingPlanner.Title, null, OnboardingPlanner.Branch, Head, "main",
            false, true, true, "abcdabcdabcdabcdabcdabcdabcdabcdabcdabcd", []);
        // The first versioning run cut 11.x first (S3); a ruleset refuses 10.x.
        h.Versioning.Branches.Add(("release/dotnet-11.x", NextHead));
        h.Versioning.BranchRefusals["release/dotnet-10.x"] = "POST repos/acme/tools/git/refs answered 422: Reference update failed";

        var merged = await h.Service.MergedAsync(repository);

        merged.Outcome.Should().Be(VersioningOnboardingOutcome.Merged, merged.Note);
        merged.Note.Should().Contain("release/dotnet-11.x exists already")
            .And.Contain("release/dotnet-10.x was not created: POST repos/acme/tools/git/refs answered 422: Reference update failed");
        (await StateAsync(store, repository)).MergeHandledAt.Should().NotBeNull("a refusal is noted, not retried");
    }

    [Fact]
    public async Task D3_the_preview_plans_without_writing_anything()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var h = Create(store);

        var preview = await h.Service.PreviewAsync(repository, new HashSet<EOnboardingFeature> { EOnboardingFeature.SizeLabels });

        preview.Plan!.OnMerge.Should().Equal([EOnboardingFeature.SizeLabels]);
        h.Writer.DependencyJobs.Should().BeEmpty();
        h.Pulls.Created.Should().BeEmpty();
        using var read = store.OpenAsyncSession();
        (await read.LoadAsync<VersioningOnboardingState>(VersioningOnboardingState.ForRepository(repository.Id.Value))).Should().BeNull();
    }

    [Fact]
    public async Task Issue657_the_formatting_target_is_the_default_branch_head_with_its_workflow_and_merge_queue()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        const string workflow = "name: formatting\n";
        const string yml = "mergeQueue:\n  enabled: true\n";
        var forge = new ScriptedDiffService();
        forge.Trees["main"] = new ForgeTree(Head, "tree-" + Head[..4],
            [new ForgeTreeEntry(".github/workflows/formatting.yml", workflow.Length), new ForgeTreeEntry(CoverageYml.FileName, yml.Length)], false);
        forge.Files[$"{Head}/.github/workflows/formatting.yml"] = workflow;
        forge.Files[$"{Head}/{CoverageYml.FileName}"] = yml;
        var h = Create(store, forge);

        var (target, refusal) = await h.Service.FormattingTargetAsync(repository);

        refusal.Should().BeNull();
        target.Should().Be(new FormattingTarget("main", Head, workflow, MergeQueue: true));
    }

    [Fact]
    public async Task Issue657_a_repository_without_the_workflow_has_a_target_without_one()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var h = Create(store);

        var (target, _) = await h.Service.FormattingTargetAsync(repository);

        target.Should().Be(new FormattingTarget("main", Head, null, MergeQueue: false), "the action refuses it: set up Formatting first (D1)");
    }

    [Fact]
    public async Task Issue657_an_unreadable_or_unplannable_repository_has_no_target()
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var forge = Repository(Head);
        var h = Create(store, forge);
        forge.Trees.Clear();

        (await h.Service.FormattingTargetAsync(repository)).Should().Be(((FormattingTarget?)null, "main could not be read from the forge."));

        repository.Archived = true;
        (await h.Service.FormattingTargetAsync(repository)).Refusal.Should().Be("The repository is disconnected, archived or has no default branch.");
    }

    [Theory]
    [InlineData("format", false)]
    [InlineData("lint", true)]
    public async Task Issue657_the_formatting_pull_request_hands_the_patch_to_the_writer_on_the_mode_s_branch(string mode, bool workflows)
    {
        using var store = GetDocumentStore();
        var repository = await SeedRepositoryAsync(store);
        var h = Create(store);
        byte[] patch = [1, 2, 3];

        var opened = await h.Service.FormattingPullRequestAsync(repository,
            new FormattingCommit(mode, Head, "Tidy", "The body", patch, ["vendor/"], workflows));

        opened.Opened.Should().BeTrue(opened.Note);
        var push = h.Writer.Requests("onboarding").Single();
        (push.Format, push.Patch, push.ExpectedSha).Should().Be((mode, Convert.ToBase64String(patch), Head));
        push.Exclude.Should().Equal("vendor/");
        h.Queue.WriterAccesses.Single().Workflows.Should().Be(workflows, "D7: only a patch that touches .github asks for workflows: write");
        var created = h.Pulls.Created.Single();
        (created.Head, created.Base, created.Title, created.Body).Should().Be(($"mintplayer/{mode}", "main", "Tidy", "The body"));
        opened.Number.Should().BeGreaterThan(0);
        h.Queue.RevokedTokens.Should().HaveCount(1);
    }
}

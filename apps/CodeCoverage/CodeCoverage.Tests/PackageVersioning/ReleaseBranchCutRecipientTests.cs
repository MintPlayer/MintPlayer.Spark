using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.LookupReferences;
using CodeCoverage.PackageVersioning;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Assertions;
using Xunit;

namespace CodeCoverage.Tests.PackageVersioning;

/// <summary>
/// The server host's release-branch cuts (docs/coverage_package_versioning_PRD.md D12): behind the resolved auto-cut policy,
/// a branch that exists already left alone, and the merged pull request told only by the cut that created the branch.
/// </summary>
public class ReleaseBranchCutRecipientTests : CoverageTest
{
    private const string RepositoryId = "repositories/153";
    private const string AccountId = "accounts/github/1";
    private const string RunId = "versioningruns/github/153/9.1";
    private static readonly string Sha = new('a', 40);

    private static VersioningRunBranchCut Cut(int major, int? pullRequest = 42, string? branch = null, string? commit = null) => new()
    {
        Branch = branch ?? $"release/{major}.x", Major = major, Commit = commit ?? Sha, Packages = ["Acme.Core"], PullRequest = pullRequest,
    };

    private static async Task SeedAsync(ISparkStore store, bool? accountOn, EAutoCutReleaseBranchPolicy policy, params VersioningRunBranchCut[] cuts)
    {
        using var session = store.OpenSession();
        if (accountOn is { } on) await session.StoreAsync(new Account { AutoCutReleaseBranches = on }, AccountId);
        await session.StoreAsync(new Repository
        {
            Account = accountOn is null ? null : AccountId, FullName = "acme/widgets", Provider = EForgeProvider.GitHub, AutoCutReleaseBranches = policy,
        }, RepositoryId);
        await session.StoreAsync(new VersioningRun { Repository = RepositoryId, BranchCuts = [.. cuts] }, RunId);
        await session.SaveChangesAsync();
    }

    private static async Task HandleAsync(ISparkStore store, FakeForgeVersioning forge)
    {
        using var session = store.OpenSession();
        await new ReleaseBranchCutRecipient(session, [forge], NullLogger<ReleaseBranchCutRecipient>.Instance)
            .HandleAsync(new CutReleaseBranchesMessage { RunId = RunId });
    }

    private static async Task<List<string?>> OutcomesAsync(ISparkStore store)
    {
        using var session = store.OpenSession();
        var run = await session.LoadAsync<VersioningRun>(RunId);
        return [.. run!.BranchCuts.Select(c => c.Outcome)];
    }

    [Theory]
    [InlineData(null, EAutoCutReleaseBranchPolicy.Inherit, true)]
    [InlineData(false, EAutoCutReleaseBranchPolicy.Inherit, false)]
    [InlineData(false, EAutoCutReleaseBranchPolicy.Enabled, true)]
    [InlineData(true, EAutoCutReleaseBranchPolicy.Disabled, false)]
    public async Task Branches_are_cut_only_when_the_resolved_policy_is_on(bool? accountOn, EAutoCutReleaseBranchPolicy policy, bool cut)
    {
        var store = Store;
        await SeedAsync(store, accountOn, policy, Cut(10));
        var forge = new FakeForgeVersioning();

        await HandleAsync(store, forge);

        forge.Branches.Should().Equal(cut ? [("release/10.x", Sha)] : []);
        (await OutcomesAsync(store)).Should().Equal(cut ? "created" : "disabled");
    }

    [Fact]
    public async Task An_existing_branch_is_left_alone_and_only_a_created_one_is_announced()
    {
        var store = Store;
        await SeedAsync(store, true, EAutoCutReleaseBranchPolicy.Inherit, Cut(10, 42), Cut(8, 43), Cut(6, pullRequest: null));
        var forge = new FakeForgeVersioning();
        forge.Branches.Add(("release/8.x", new string('b', 40)));

        await HandleAsync(store, forge);
        await HandleAsync(store, forge);

        forge.Branches.Should().Equal(("release/8.x", new string('b', 40)), ("release/10.x", Sha), ("release/6.x", Sha));
        forge.Comments.Select(c => c.Number).Should().Equal(42);
        forge.Comments[0].Body.Should().Be(ReleaseBranchCutRecipient.Comment(Cut(10)));
        forge.Comments[0].Body.Should().Contain("`backport: 10.x`");
        (await OutcomesAsync(store)).Should().Equal("created", "exists", "created");
    }

    [Fact]
    public void A_release_line_cut_says_the_line_was_cut_not_left()
    {
        // The same text as the action's cutComment (releases.test.ts).
        var cut = Cut(12);
        cut.Branch = "release/dotnet-12.x";
        cut.Ecosystem = "dotnet";

        ReleaseBranchCutRecipient.Comment(cut).Should().Be(
            "`Acme.Core` now target dotnet 12, so the release line `release/dotnet-12.x` was cut at aaaaaaaaaaaa. "
            + "Packages release only from release lines: a change ships once its pull request is backported there.\n\n"
            + "The branch is protected only when a ruleset matches it.");
    }

    [Fact]
    public async Task A_name_or_commit_that_is_not_plain_is_never_sent_to_the_forge()
    {
        var store = Store;
        await SeedAsync(store, true, EAutoCutReleaseBranchPolicy.Inherit,
            Cut(10, branch: "release/*.x"), Cut(9, branch: "release/../9.x"), Cut(8, commit: "HEAD~1"));
        var forge = new FakeForgeVersioning();

        await HandleAsync(store, forge);

        forge.Branches.Should().BeEmpty();
        (await OutcomesAsync(store)).Should().Equal("invalid", "invalid", "invalid");
    }
}

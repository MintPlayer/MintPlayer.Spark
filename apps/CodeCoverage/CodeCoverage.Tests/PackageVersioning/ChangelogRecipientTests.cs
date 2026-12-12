using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.LookupReferences;
using CodeCoverage.PackageVersioning;
using CodeCoverage.Tests._Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using Xunit;

namespace CodeCoverage.Tests.PackageVersioning;

/// <summary>
/// #693 M11 (D3, D16): the changelog copy of a package Release, written and read through <see cref="ISparkSession"/> only, so
/// every case runs on every store.
/// </summary>
public class ChangelogRecipientTests : CoverageTest
{
    private const long Repo = 7201;
    private const long Sibling = 72010;
    private static readonly string RepoId = Repository.DocumentId(EForgeProvider.GitHub, Repo);
    private static readonly string SiblingId = Repository.DocumentId(EForgeProvider.GitHub, Sibling);
    private static readonly DateTimeOffset Monday = new(2026, 11, 23, 9, 0, 0, TimeSpan.Zero);

    /// <summary>The test's store, a session per scope (#777: the store is the leg's, no longer a theory over two).</summary>
    private ServiceProvider Provider()
    {
        var services = new ServiceCollection().AddLogging();
        AddAppStore(services);
        return services.BuildServiceProvider();
    }

    private static Task InScopeAsync(ServiceProvider provider, Func<ISparkSession, Task> work) => provider.InScopeAsync(work);

    private static async Task SeedAsync(ServiceProvider provider, EChangelogPolicy policy = EChangelogPolicy.Enabled, bool accountChangelog = false)
        => await InScopeAsync(provider, async session =>
        {
            await session.StoreAsync(new Account { Changelog = accountChangelog }, "accounts/github/1");
            foreach (var (id, gitHubId) in new[] { (RepoId, Repo), (SiblingId, Sibling) })
                await session.StoreAsync(new Repository
                {
                    GitHubId = gitHubId, Name = "lib", FullName = $"acme/lib{gitHubId}", OwnerLogin = "acme", Account = "accounts/github/1", Changelog = policy,
                }, id);
            await session.SaveChangesAsync();
        });

    private static Task PublishAsync(ServiceProvider provider, string repositoryId, string tag, string body, DateTimeOffset at, bool prerelease = false)
        => InScopeAsync(provider, session => new ChangelogRecipient(session).HandleAsync(new ForgeWebhookMessage<ReleasePublished>(EForgeProvider.GitHub,
            new ReleasePublished(repositoryId, tag, at, new ForgeReleaseNotes(tag, body, prerelease, "master")))));

    private static async Task<List<ChangelogRelease>> ListAsync(ServiceProvider provider, string repositoryId)
    {
        List<ChangelogRelease> releases = [];
        await InScopeAsync(provider, async session =>
            releases = await ChangelogRecipient.ForRepositoryAsync(session, (await session.LoadAsync<Repository>(repositoryId))!));
        return releases;
    }

    [Fact]
    public async Task A_package_release_is_copied_and_the_run_release_is_not()
    {
        using var provider = Provider();
        await SeedAsync(provider);

        await PublishAsync(provider, RepoId, "Acme.Core/v11.2.0", "### Features\n- Faster (#12)", Monday);
        await PublishAsync(provider, RepoId, "Acme.Core/v11.3.0-preview.1", "### Fixes\n- Crash (#13)", Monday.AddDays(1), prerelease: true);
        await PublishAsync(provider, RepoId, "release/2026-11-23", "Every package", Monday.AddDays(1));
        await PublishAsync(provider, SiblingId, "Acme.Core/v1.0.0", "First release.", Monday.AddDays(2));

        var releases = await ListAsync(provider, RepoId);
        releases.Select(r => (r.Package, r.Version, r.Prerelease)).Should().Equal(
            ("Acme.Core", "11.3.0-preview.1", true), ("Acme.Core", "11.2.0", false));
        var first = releases[1];
        (first.Id.Value, first.Repository, first.Tag, first.Target, first.Notes, first.ReleasedAtUtc).Should().Be(
            (ChangelogRelease.DocumentId(EForgeProvider.GitHub, Repo, "Acme.Core/v11.2.0").ToLowerInvariant(), RepoId.ToLowerInvariant(), "Acme.Core/v11.2.0", (string?)"master",
                "### Features\n- Faster (#12)", Monday.UtcDateTime));
    }

    [Fact]
    public async Task An_edit_updates_the_notes_and_keeps_the_published_time()
    {
        using var provider = Provider();
        await SeedAsync(provider);
        await PublishAsync(provider, RepoId, "Acme.Core/v11.2.0", "### Features\n- Fsater (#12)", Monday);

        await InScopeAsync(provider, session => new ChangelogRecipient(session).HandleAsync(new ForgeWebhookMessage<ReleaseEdited>(EForgeProvider.GitHub,
            new ReleaseEdited(RepoId, "Acme.Core/v11.2.0", new ForgeReleaseNotes("Acme.Core 11.2.0", "### Features\n- Faster (#12)", false, "master")))));

        var release = (await ListAsync(provider, RepoId)).Should().ContainSingle().Which;
        (release.Notes, release.ReleasedAtUtc).Should().Be(("### Features\n- Faster (#12)", Monday.UtcDateTime));
    }

    [Theory]
    [InlineData(EChangelogPolicy.Inherit, false, false)]
    [InlineData(EChangelogPolicy.Inherit, true, true)]
    [InlineData(EChangelogPolicy.Disabled, true, false)]
    [InlineData(EChangelogPolicy.Enabled, false, true)]
    public async Task Only_a_repository_with_the_changelog_on_is_copied(EChangelogPolicy policy, bool accountChangelog, bool copied)
    {
        using var provider = Provider();
        await SeedAsync(provider, policy, accountChangelog);

        await PublishAsync(provider, RepoId, "Acme.Core/v11.2.0", "notes", Monday);

        (await ListAsync(provider, RepoId)).Should().HaveCount(copied ? 1 : 0);
    }

    [Fact]
    public void Title_correction_follows_the_changelog_unless_the_repository_decides()
    {
        var on = new Account { Changelog = true };
        Repository.ResolvePrTitleCorrection(new Repository(), on).Should().Be((true, "organization changelog"));
        Repository.ResolvePrTitleCorrection(new Repository { PrTitleCorrection = EPrTitlePolicy.Disabled }, on).Should().Be((false, "repository"));
        Repository.ResolvePrTitleCorrection(new Repository { Changelog = EChangelogPolicy.Enabled }, new Account()).Should().Be((true, "repository changelog"));
        Repository.ResolvePrTitleCorrection(new Repository(), new Account()).Should().Be((false, "organization"));
        Repository.ResolvePrTemplate(new Repository(), null).Should().Be((true, "default"));
        Repository.ResolvePrTemplate(new Repository(), new Account { PrTemplate = EPrTemplateDefault.Disabled }).Should().Be((false, "organization"));
        Repository.ResolvePrTemplate(new Repository { PrTemplate = EPrTemplatePolicy.Enabled }, new Account { PrTemplate = EPrTemplateDefault.Disabled })
            .Should().Be((true, "repository"));
    }
}

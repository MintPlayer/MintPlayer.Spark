using MintPlayer.Spark.Abstractions.Storage;
using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using MintPlayer.Spark;
using Xunit;

namespace CodeCoverage.Tests.Services;

/// <summary>
/// The two visibility rules, and the fact that they deliberately disagree.
/// <para>
/// Collapsing them back into one is the tempting simplification and would be a bug either way:
/// routing the by-name lookups through the listing rule 404s every badge already embedded in a
/// README the moment a repository is transferred, and routing the listings through the resolution
/// rule restores the original complaint — an account page advertising repositories the app lost
/// access to. So both directions are asserted, not just the new one.
/// </para>
/// </summary>
public class RepositoryVisibilityTests : CoverageTest
{

    private static Repository Repo(long id, string owner, string name, bool isPrivate = false,
        RepositoryConnection connection = RepositoryConnection.Connected,
        EForgeProvider provider = EForgeProvider.GitHub)
        => new()
        {
            GitHubId = id,
            Name = name,
            FullName = $"{owner}/{name}",
            OwnerLogin = owner,
            Provider = provider,
            IsPrivate = isPrivate,
            Connection = connection,
        };

    /// <summary>
    /// The allowed set both rules take: owner KEYS, never bare logins.
    /// </summary>
    /// <remarks>
    /// ⚠️ These tests passed bare logins until 2026-09-21, which is how
    /// <see cref="RepositoryVisibility.IsListed"/> came to compare <c>OwnerLogin</c> — the test
    /// agreed with the bug, so the multi-forge merge moved its query twin to <c>OwnerKey</c> and
    /// left this one behind with nothing to notice. Spelling the key out here is deliberate: a
    /// helper that silently qualified a login would hide exactly the mistake that happened.
    /// </remarks>
    private static string[] Owners(params string[] logins)
        => [.. logins.Select(l => new ForgeOwner(EForgeProvider.GitHub, l).ToString())];

    [Fact]
    public void A_disconnected_public_repository_is_still_visible_but_no_longer_listed()
    {
        var repository = Repo(1, "acme", "widgets", connection: RepositoryConnection.Disconnected);

        RepositoryVisibility.IsVisible(repository, []).Should().BeTrue();
        RepositoryVisibility.IsListed(repository, []).Should().BeFalse();
    }

    [Fact]
    public void Its_owner_still_sees_it_listed()
    {
        var repository = Repo(1, "acme", "widgets", connection: RepositoryConnection.Disconnected);

        RepositoryVisibility.IsListed(repository, Owners("acme")).Should().BeTrue();
    }

    [Fact]
    public void A_connected_public_repository_is_listed_for_everyone()
    {
        RepositoryVisibility.IsListed(Repo(1, "acme", "widgets"), []).Should().BeTrue();
    }

    [Fact]
    public void A_private_repository_is_never_listed_to_a_stranger()
    {
        RepositoryVisibility.IsListed(Repo(1, "acme", "secret", isPrivate: true), []).Should().BeFalse();
        RepositoryVisibility.IsListed(Repo(1, "acme", "secret", isPrivate: true), Owners("acme")).Should().BeTrue();
    }

    /// <summary>
    /// The reason both rules compare a KEY and not a login: a login is unique only per forge.
    /// </summary>
    /// <remarks>
    /// ⚠️ <c>acme</c> on GitLab and <c>acme</c> on GitHub are unrelated principals that produce
    /// the same string. Compared by login, whoever holds one would list the other's private
    /// repositories — and the failure grants access, so nothing about it is visible. Both rules are
    /// asserted here because they are separately written and have already drifted apart once.
    /// </remarks>
    [Fact]
    public void The_same_login_on_another_forge_is_a_different_principal()
    {
        var gitlab = Repo(1, "acme", "secret", isPrivate: true, provider: EForgeProvider.GitLab);
        var github = Repo(1, "acme", "secret", isPrivate: true);

        // Holding the GitHub owner grants nothing on GitLab, and vice versa.
        RepositoryVisibility.IsListed(gitlab, Owners("acme")).Should().BeFalse();
        RepositoryVisibility.IsVisible(gitlab, Owners("acme")).Should().BeFalse();

        RepositoryVisibility.IsListed(github, Owners("acme")).Should().BeTrue();
        RepositoryVisibility.IsVisible(github, Owners("acme")).Should().BeTrue();
    }

    /// <summary>
    /// The trap this rule was written around. Every repository document predates the Connection
    /// field, so the property is simply absent from the stored JSON — and an absent field does not
    /// satisfy an equality in RavenDB. Written as <c>== Connected</c>, this filter would have hidden
    /// every existing repository from every anonymous visitor the moment it deployed.
    /// </summary>
    [SkippableFact]
    public async Task A_document_stored_without_the_Connection_field_is_still_listed()
    {
        Skip.IfNot(Store.ProviderName == SparkStoreProviders.RavenDb, "A document that lacks a field exists only on RavenDB (#777).");
        var store = Store;

        using (var session = store.OpenSession())
        {
            await session.StoreAsync(Repo(1, "acme", "widgets"), Repository.DocumentId(EForgeProvider.GitHub, 1));
            await session.SaveChangesAsync();
        }

        // Actually remove the property, rather than setting it to null: "absent" and "null" are
        // different things to RavenDB, and "absent" is what a pre-existing document has.
        store.AsRavenStore().Operations.Send(new Raven.Client.Documents.Operations.PatchOperation(
            Repository.DocumentId(EForgeProvider.GitHub, 1),
            changeVector: null,
            new Raven.Client.Documents.Operations.PatchRequest { Script = "delete this.Connection;" }));

        await WaitForConsistencyAsync();

        // Through the Spark session, as the app queries (#756): its provider turns the filter's Contains into RavenDB's In.
        using (var session = store.OpenSession())
        {
            var listed = await session.ToListAsync(session.Query<Repository, CodeCoverage.Indexes.Repositories_Overview_View>()
                .Where(RepositoryVisibility.ListingFilter([])));

            listed.Should().ContainSingle();
        }
    }
}

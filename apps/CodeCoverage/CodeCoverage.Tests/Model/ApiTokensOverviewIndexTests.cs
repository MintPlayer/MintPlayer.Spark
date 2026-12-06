using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Indexes;
using Xunit;

namespace CodeCoverage.Tests.Model;

/// <summary>
/// <see cref="ApiTokens_Overview"/> reads the owner's login, key and forge from the token's
/// <see cref="ApiToken.Account"/>, and follows the account when it changes.
/// </summary>
/// <remarks>
/// Queried with <c>ProjectInto&lt;VApiToken&gt;()</c>: without it RavenDB materialises the result
/// from the token document, where the three account fields do not exist, and they come back null
/// with no error.
/// </remarks>
public class ApiTokensOverviewIndexTests : CoverageTest
{
    private static readonly string GitHubAcme = Account.DocumentId(EForgeProvider.GitHub, 7);
    private static readonly string GitLabAcme = Account.DocumentId(EForgeProvider.GitLab, 8);

    /// <summary>A view since #756 M8i: the driver readies it with the app's other views, as <c>UseSpark()</c> does (#777).</summary>
    private Task<ISparkStore> StoreWithIndexAsync() => Task.FromResult(Store);

    private static async Task SeedAsync(ISparkStore store)
    {
        using var seed = store.OpenSession();
        await seed.StoreAsync(new Account { GitHubId = 7, Login = "acme" }, GitHubAcme);
        await seed.StoreAsync(new Account { GitHubId = 8, Login = "acme-group", Provider = EForgeProvider.GitLab }, GitLabAcme);
        await seed.StoreAsync(new ApiToken { Account = Id<Account>.FromTrusted(GitHubAcme), Description = "github", Hash = "h1" }, "apitokens/github");
        await seed.StoreAsync(new ApiToken { Account = Id<Account>.FromTrusted(GitLabAcme), Description = "gitlab", Hash = "h2" }, "apitokens/gitlab");
        await seed.StoreAsync(new ApiToken { Account = null, Description = "orphan", Hash = "h3" }, "apitokens/orphan");
        await seed.SaveChangesAsync();
    }

    private static async Task<VApiToken> ReadAsync(ISparkStore store, string description)
    {
        using var session = store.OpenSession();
        var spark = session;
        return await spark.SingleAsync(spark.Query<VApiToken, ApiTokens_Overview>()
            .Where(t => t.Description == description));
    }

    [Fact]
    public async Task The_owner_fields_are_read_from_the_account()
    {
        var store = await StoreWithIndexAsync();
        await SeedAsync(store);
        await WaitForConsistencyAsync();

        var github = await ReadAsync(store, "github");
        github.Account.Should().Be(Id<Account>.FromTrusted(GitHubAcme));
        github.AccountLogin.Should().Be("acme");
        github.AccountOwnerKey.Should().Be("github:acme");
        github.Provider.Should().Be(EForgeProvider.GitHub);

        var gitlab = await ReadAsync(store, "gitlab");
        gitlab.AccountLogin.Should().Be("acme-group");
        gitlab.AccountOwnerKey.Should().Be("gitlab:acme-group");
        gitlab.Provider.Should().Be(EForgeProvider.GitLab);
    }

    /// <summary>The index's spelled-out key must equal what the rest of the app computes.</summary>
    [Fact]
    public async Task The_indexed_key_equals_the_accounts_own_OwnerKey()
    {
        var store = await StoreWithIndexAsync();
        await SeedAsync(store);
        await WaitForConsistencyAsync();

        using var session = store.OpenSession();
        foreach (var (description, accountId) in new[] { ("github", GitHubAcme), ("gitlab", GitLabAcme) })
        {
            var account = await session.LoadAsync<Account>(accountId);
            (await ReadAsync(store, description)).AccountOwnerKey.Should().Be(account.OwnerKey);
        }
    }

    [Fact]
    public async Task A_token_without_an_account_projects_no_owner()
    {
        var store = await StoreWithIndexAsync();
        await SeedAsync(store);
        await WaitForConsistencyAsync();

        var orphan = await ReadAsync(store, "orphan");
        orphan.AccountLogin.Should().BeNull();
        orphan.AccountOwnerKey.Should().BeNull();
        orphan.Provider.HasValue.Should().BeFalse();
    }

    /// <summary>
    /// The reason the fields moved off the token: a rename of the account re-indexes its tokens, so
    /// the login and key are the account's current ones rather than a copy from minting time.
    /// </summary>
    [Fact]
    public async Task Renaming_the_account_reindexes_its_tokens()
    {
        var store = await StoreWithIndexAsync();
        await SeedAsync(store);
        await WaitForConsistencyAsync();

        using (var rename = store.OpenSession())
        {
            (await rename.LoadAsync<Account>(GitHubAcme)).Login = "acme-renamed";
            await rename.SaveChangesAsync();
        }
        await WaitForConsistencyAsync();

        var github = await ReadAsync(store, "github");
        github.AccountLogin.Should().Be("acme-renamed");
        github.AccountOwnerKey.Should().Be("github:acme-renamed");
        github.Account.Should().Be(Id<Account>.FromTrusted(GitHubAcme));
    }
}

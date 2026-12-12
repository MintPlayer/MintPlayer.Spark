using MintPlayer.Spark.Abstractions.Storage;
using System.Security.Claims;
using CodeCoverage.CustomActions;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using CodeCoverage.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using NSubstitute;
using Xunit;

namespace CodeCoverage.Tests.CustomActions;

/// <summary>
/// Revoking an upload token — the ownership check, and that a permitted revoke actually revokes.
/// </summary>
/// <remarks>
/// <para>
/// ⚠️ <b>This file did not exist while revoke was broken for every user on production.</b> The
/// action passed <c>token.AccountLogin</c> ("acme") to <c>CanManageOwnerAsync</c>, which compares
/// owner KEYS ("github:acme"), so the ownership check refused unconditionally and the button did
/// nothing but show an error. Fail-closed, so nothing alerted.
/// </para>
/// <para>
/// The double below is <b>argument-sensitive</b>: it answers only for the key the real
/// <c>SparkVisibility</c> would have produced. A stub returning a fixed bool for
/// <c>Arg.Any&lt;string&gt;()</c> cannot detect that the wrong value was passed, which is exactly
/// how the sibling delete-data bug survived a test file named after it.
/// </para>
/// </remarks>
public class RevokeTokenActionTests : CoverageTest
{
    private const string Owner = "acme";
    private const string TokenId = "apitokens/1-A";

    private static string OwnerKey => new ForgeOwner(EForgeProvider.GitHub, Owner).ToString();

    private sealed record Harness(RevokeTokenAction Action, IClientAccessor Client);

    private Harness CreateAction(ISparkSession session, bool canManageOwner)
    {
        var client = Substitute.For<IClientAccessor>();
        var manager = Substitute.For<IManager>();
        manager.Client.Returns(client);

        var visibility = Substitute.For<ISparkVisibility>().ManagingWhatItSees();
        visibility.CanManageOwnerAsync(Arg.Any<string>())
            .Returns(call => Task.FromResult(
                canManageOwner && string.Equals(call.Arg<string>(), OwnerKey, StringComparison.OrdinalIgnoreCase)));

        var services = new ServiceCollection();
        services.AddLogging();
        AddAppSession(services, session);
        services.AddSingleton(manager);
        services.AddSingleton(visibility);
        services.AddSingleton<IHttpContextAccessor>(new HttpContextAccessor
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity()) },
        });
        services.AddScoped<RevokeTokenAction>();

        return new Harness(services.BuildServiceProvider().GetRequiredService<RevokeTokenAction>(), client);
    }

    private static readonly string OwnerAccount = Account.DocumentId(EForgeProvider.GitHub, 1);
    private static readonly string OtherAccount = Account.DocumentId(EForgeProvider.GitHub, 2);

    /// <summary>
    /// The token names its account by document id; the action reads the account's owner KEY from
    /// the account itself, so both accounts exist here.
    /// </summary>
    private static async Task SeedAsync(ISparkStore store, DateTime? revokedAt = null, string? account = null)
    {
        using var session = store.OpenSession();
        await session.StoreAsync(new Account { GitHubId = 1, Login = Owner }, OwnerAccount);
        await session.StoreAsync(new Account { GitHubId = 2, Login = "someone-else" }, OtherAccount);
        await session.StoreAsync(new ApiToken
        {
            Description = "ci",
            Account = Id<Account>.FromTrusted(account ?? OwnerAccount),
            Scope = "Account",
            RevokedAtUtc = revokedAt,
        }, TokenId);
        await session.SaveChangesAsync();
    }

    /// <summary>The rows ticked on the account's upload-token card (#467, D22: a query action).</summary>
    private static CustomActionArgs ArgsFor(params string?[] tokenIds) => new()
    {
        SelectedItems = [.. tokenIds.Where(id => id is not null).Select(id => new QueryResultItem { Id = id!, Values = [] })],
    };

    private static async Task<DateTime?> RevokedAtAsync(ISparkStore store)
    {
        using var verify = store.OpenSession();
        return (await verify.LoadAsync<ApiToken>(TokenId)).RevokedAtUtc;
    }

    [Fact]
    public async Task A_manager_of_the_account_revokes_the_token()
    {
        var store = Store;
        await SeedAsync(store);

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: true).Action.ExecuteAsync(ArgsFor(TokenId));

        (await RevokedAtAsync(store)).Should().HaveValue();
    }

    /// <summary>
    /// The escalation attempt, and the one that must keep working whatever else changes.
    /// </summary>
    [Fact]
    public async Task Someone_who_does_not_manage_the_account_is_refused()
    {
        var store = Store;
        await SeedAsync(store);

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: false).Action.ExecuteAsync(ArgsFor(TokenId));

        (await RevokedAtAsync(store)).Should().NotHaveValue();
    }

    /// <summary>
    /// The caller manages <c>acme</c>, but the token belongs to another account: refused. The key
    /// checked is the TOKEN's account's, read from that account, not anything the caller supplies.
    /// </summary>
    [Fact]
    public async Task A_token_of_an_account_the_caller_does_not_manage_is_refused()
    {
        var store = Store;
        await SeedAsync(store, account: OtherAccount);

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: true).Action.ExecuteAsync(ArgsFor(TokenId));

        (await RevokedAtAsync(store)).Should().NotHaveValue();
    }

    /// <summary>
    /// A token with no account, or one whose account no longer exists, cannot be attributed to
    /// anyone, so it cannot be revoked through this path either — the check must not fall open on a null.
    /// </summary>
    /// <remarks>An account that no longer exists is RavenDB's case: a relational store keeps the reference as a foreign
    /// key, which refuses the token, and the account's delete while a token refers to it.</remarks>
    [SkippableTheory]
    [InlineData(null)]
    [InlineData("accounts/github/404")]
    public async Task A_token_without_a_resolvable_account_is_refused_rather_than_allowed(string? account)
    {
        Skip.If(account is not null && Store.ProviderName != SparkStoreProviders.RavenDb, "A dangling reference exists on RavenDB only.");
        var store = Store;
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ApiToken { Description = "orphan", Account = account is null ? default(Id<Account>?) : Id<Account>.FromTrusted(account), Scope = "Account" }, TokenId);
            await seed.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: true).Action.ExecuteAsync(ArgsFor(TokenId));

        (await RevokedAtAsync(store)).Should().NotHaveValue();
    }

    [Fact]
    public async Task An_already_revoked_token_keeps_its_original_timestamp()
    {
        var store = Store;
        var original = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        await SeedAsync(store, revokedAt: original);

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: true).Action.ExecuteAsync(ArgsFor(TokenId));

        (await RevokedAtAsync(store)).Should().Be(original);
    }

    /// <summary>
    /// Every exit notifies — a silent return is indistinguishable from success in the browser, which
    /// the action's own remarks call out.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Every_outcome_tells_the_user_something(bool canManageOwner)
    {
        var store = Store;
        await SeedAsync(store);

        Harness harness;
        using (var session = store.OpenSession())
        {
            harness = CreateAction(session, canManageOwner);
            await harness.Action.ExecuteAsync(ArgsFor(TokenId));
        }

        harness.Client.ReceivedWithAnyArgs().Notify(default(string)!, default);
    }

    /// <summary>
    /// A selection is revoked entirely or not at all: one token of an account the caller does not
    /// manage refuses the whole request, so the token they do manage keeps working too.
    /// </summary>
    [Fact]
    public async Task One_token_the_caller_does_not_manage_refuses_the_whole_selection()
    {
        var store = Store;
        await SeedAsync(store);
        const string foreignToken = "apitokens/2-A";
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ApiToken { Description = "theirs", Account = Id<Account>.FromTrusted(OtherAccount), Scope = "Account" }, foreignToken);
            await seed.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: true).Action.ExecuteAsync(ArgsFor(TokenId, foreignToken));

        (await RevokedAtAsync(store)).Should().NotHaveValue();
        using var verify = store.OpenSession();
        ((await verify.LoadAsync<ApiToken>(foreignToken)).RevokedAtUtc).Should().NotHaveValue();
    }

    [Fact]
    public async Task Every_selected_token_the_caller_manages_is_revoked()
    {
        var store = Store;
        await SeedAsync(store);
        const string secondToken = "apitokens/3-A";
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new ApiToken { Description = "second", Account = Id<Account>.FromTrusted(OwnerAccount), Scope = "Account" }, secondToken);
            await seed.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
            await CreateAction(session, canManageOwner: true).Action.ExecuteAsync(ArgsFor(TokenId, secondToken));

        (await RevokedAtAsync(store)).Should().HaveValue();
        using var verify = store.OpenSession();
        ((await verify.LoadAsync<ApiToken>(secondToken)).RevokedAtUtc).Should().HaveValue();
    }

    [Fact]
    public async Task No_token_in_context_is_reported_rather_than_ignored()
    {
        var store = Store;

        Harness harness;
        using (var session = store.OpenSession())
        {
            harness = CreateAction(session, canManageOwner: true);
            await harness.Action.ExecuteAsync(ArgsFor());
        }

        harness.Client.ReceivedWithAnyArgs().Notify(default(string)!, default);
    }
}

using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark;
using CodeCoverage.Forge;
using System.Security.Claims;
using System.Text.Encodings.Web;
using CodeCoverage.ApiTokens;
using CodeCoverage.Entities;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace CodeCoverage.Tests.ApiTokens;

/// <summary>
/// The handler that turns an upload token into an identity.
/// <para>
/// It was at <b>0% coverage</b> while being the sole authentication path for every CI upload this
/// service accepts. Nothing here is subtle, which is exactly why it deserves tests: the difference
/// between <c>NoResult</c> and <c>Fail</c> decides whether another scheme gets a turn, and the
/// difference between a revoked token failing and succeeding is the whole point of revocation.
/// </para>
/// </summary>
public class ApiTokenAuthenticationHandlerTests : CoverageTest
{
    /// <summary>A repository id as every store gives it back: lower case (#536 D7).</summary>
    private static string Repo(long id) => Repository.DocumentId(EForgeProvider.GitHub, id).ToLowerInvariant();

    private static async Task<ApiTokenAuthenticationHandler> CreateAsync(
        ISparkSession session, string? authorizationHeader)
    {
        var options = new Mock<AuthenticationSchemeOptions>();
        // The generated constructor takes the handler's own dependencies first, then the base's.
        var handler = new ApiTokenAuthenticationHandler(
            session, options, NullLoggerFactory.Instance, UrlEncoder.Default);

        var context = new DefaultHttpContext();
        if (authorizationHeader is not null)
            context.Request.Headers.Authorization = authorizationHeader;

        await handler.InitializeAsync(
            new AuthenticationScheme(ApiTokenAuthenticationHandler.SchemeName, null, typeof(ApiTokenAuthenticationHandler)),
            context);

        return handler;
    }

    /// <summary>Minimal IOptionsMonitor; the handler only needs it to satisfy its base class.</summary>
    private sealed class Mock<T> : IOptionsMonitor<T> where T : class, new()
    {
        public T CurrentValue { get; } = new();
        public T Get(string? name) => CurrentValue;
        public IDisposable? OnChange(Action<T, string?> listener) => null;
    }

    private static async Task<string> StoreTokenAsync(
        ISparkSession session,
        Action<ApiToken>? customise = null)
    {
        var value = ApiTokenService.GenerateTokenValue();
        var token = new ApiToken
        {
            Scope = "Account",
            // The account's DOCUMENT id is what the handler emits as the account claim.
            Account = Id<Account>.FromTrusted(Account.DocumentId(EForgeProvider.GitHub, 42)),
            CreatedAtUtc = DateTime.UtcNow,
            Description = "ci",
        };
        customise?.Invoke(token);

        // The account and repositories the token refers to exist, as a relational store's foreign keys require.
        if (token.Account is { IsEmpty: false } account && await session.LoadAsync<Account>(account.Value) is null)
            await session.StoreAsync(new Account { GitHubId = 42, Login = "acme" }, account.Value);
        foreach (var repositoryId in token.RepositoryIds)
            if (await session.LoadAsync<Repository>(repositoryId) is null)
                await session.StoreAsync(new Repository { Name = repositoryId, FullName = $"acme/{repositoryId}" }, repositoryId);

        token.Hash = ApiTokenService.Hash(value);
        await session.StoreAsync(token, ApiToken.NewDocumentId());
        await session.SaveChangesAsync();
        return value;
    }

    /// <summary>
    /// No header at all is NoResult, not Fail. The distinction matters: this scheme runs alongside
    /// the GitHub cookie scheme, and failing here would abort authentication for browser callers
    /// who never intended to present a token.
    /// </summary>
    [Theory]
    [InlineData(null)]           // no header
    [InlineData("")]             // empty header
    [InlineData("Basic abc")]    // wrong scheme
    [InlineData("Bearer")]       // scheme with no value
    [InlineData("Bearer not-a-token")] // right shape, not a token
    public async Task A_request_that_does_not_present_a_token_is_passed_over(string? header)
    {
        var store = Store;
        using var session = store.OpenSession();

        var handler = await CreateAsync(session, header);
        var result = await handler.AuthenticateAsync();

        result.Succeeded.Should().BeFalse();
        result.Failure.Should().BeNull("an absent or foreign credential must be NoResult, not Fail");
    }

    [Fact]
    public async Task An_unknown_token_fails_rather_than_being_passed_over()
    {
        var store = Store;
        using var session = store.OpenSession();

        // Well-formed but never issued: this IS a credential, and a wrong one, so it must Fail.
        var handler = await CreateAsync(session, $"Bearer {ApiTokenService.GenerateTokenValue()}");
        var result = await handler.AuthenticateAsync();

        result.Failure.Should().NotBeNull();
    }

    [Fact]
    public async Task A_revoked_token_fails()
    {
        var store = Store;
        using var seed = store.OpenSession();
        var value = await StoreTokenAsync(seed, t => t.RevokedAtUtc = DateTime.UtcNow);

        using var session = store.OpenSession();
        var handler = await CreateAsync(session, $"Bearer {value}");
        var result = await handler.AuthenticateAsync();

        result.Failure.Should().NotBeNull();
    }

    /// <summary>
    /// Both header spellings are accepted. The upload action sends "Token"; a hand-rolled curl
    /// almost always sends "Bearer". Dropping either would break real callers silently.
    /// </summary>
    [Theory]
    [InlineData("Bearer")]
    [InlineData("Token")]
    public async Task A_live_token_authenticates_and_carries_its_scope_and_owner(string scheme)
    {
        var store = Store;
        using var seed = store.OpenSession();
        var value = await StoreTokenAsync(seed, t => t.RepositoryIds = [Repo(777)]);

        using var session = store.OpenSession();
        var handler = await CreateAsync(session, $"{scheme} {value}");
        var result = await handler.AuthenticateAsync();

        result.Succeeded.Should().BeTrue(result.Failure?.Message);

        var principal = result.Principal!;
        (principal.FindFirst(ApiTokenAuthenticationHandler.ScopeClaim)?.Value).Should().Be("Account");
        // The account document id — forge and numeric id in one value — and exactly one of it. A loaded reference is
        // lower case (#536 D7, typed since #756 M8j); the upload compares it ignoring case.
        (principal.FindFirst(ApiTokenAuthenticationHandler.AccountClaim)?.Value).Should().Be("accounts/github/42");
        principal.FindAll(ApiTokenAuthenticationHandler.AccountClaim).Should().ContainSingle();
        // The retired id/provider pair is gone: nothing may reassemble an account from halves.
        principal.FindFirst("covt:accountid").Should().BeNull();
        principal.FindFirst("covt:provider").Should().BeNull();
        (principal.FindFirst(ApiTokenAuthenticationHandler.RepositoryClaim)?.Value).Should().Be(Repo(777));

        // The hash, never the token value: anything downstream that logs the principal must not be
        // able to leak a working credential.
        var hash = principal.FindFirst(ApiTokenAuthenticationHandler.TokenHashClaim)?.Value;
        hash.Should().NotBeNull();
        hash.Should().NotContain(value);
        hash.Should().Be(ApiTokenService.Hash(value));
    }

    /// <summary>
    /// A token scoped to several repositories emits one claim per repository.
    /// </summary>
    /// <remarks>
    /// ⚠️ Asserted with <c>FindAll</c>, because that is the bug this shape invites: a reader using
    /// <c>FindFirst</c> gets one of N and silently authorizes exactly one repository while refusing
    /// the rest. <c>UploadsController</c> had to change for the same reason.
    /// </remarks>
    [Fact]
    public async Task A_token_scoped_to_several_repositories_carries_a_claim_for_each()
    {
        var store = Store;
        using var seed = store.OpenSession();
        var value = await StoreTokenAsync(seed, t =>
        {
            t.Scope = "Repository";
            t.RepositoryIds = [Repo(777), Repo(888)];
        });

        using var session = store.OpenSession();
        var handler = await CreateAsync(session, $"Bearer {value}");
        var result = await handler.AuthenticateAsync();

        result.Succeeded.Should().BeTrue(result.Failure?.Message);
        var claims = result.Principal!
            .FindAll(ApiTokenAuthenticationHandler.RepositoryClaim)
            .Select(c => c.Value)
            .OrderBy(v => v, StringComparer.Ordinal)
            .ToArray();

        claims.Should().Equal([Repo(777), Repo(888)]);
    }

    /// <summary>
    /// A token with no owner scoping still authenticates, and simply carries no owner claims.
    /// Absent must mean absent — an empty-string claim would read as "owned by nobody named ''"
    /// to any downstream check that only tests for presence.
    /// </summary>
    [Fact]
    public async Task Optional_owner_claims_are_omitted_rather_than_emitted_empty()
    {
        var store = Store;
        using var seed = store.OpenSession();
        var value = await StoreTokenAsync(seed, t =>
        {
            // A token the migration could not resolve to an account.
            t.Account = null;
            t.RepositoryIds = [];
        });

        using var session = store.OpenSession();
        var handler = await CreateAsync(session, $"Bearer {value}");
        var result = await handler.AuthenticateAsync();

        result.Succeeded.Should().BeTrue(result.Failure?.Message);
        result.Principal!.FindFirst(ApiTokenAuthenticationHandler.AccountClaim).Should().BeNull();
        result.Principal!.FindFirst(ApiTokenAuthenticationHandler.RepositoryClaim).Should().BeNull();
    }
}

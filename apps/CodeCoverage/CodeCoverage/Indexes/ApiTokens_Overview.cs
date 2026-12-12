using System.Linq.Expressions;
using CodeCoverage.Entities;
using CodeCoverage.Forge;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;

namespace CodeCoverage.Indexes;

/// <summary>
/// Upload tokens with their owning account's login, key and forge — the view behind
/// <see cref="VApiToken"/> and every token list.
/// </summary>
/// <remarks>
/// <para>
/// The account is joined when the view is read (<c>Load</c>), so the login a grid shows and the key a filter matches are
/// the account's current ones, not a copy taken when the token was minted. On RavenDB the join is the index's
/// <c>LoadDocument</c>, which re-indexes a token when its account is renamed.
/// </para>
/// <para>
/// A view since #756 (M8i, PRD D7): it keeps the native index's name, so on RavenDB the deployment replaces the old
/// <c>ApiTokens/Overview</c> with it, and the app waits at startup for a view new to the database. A missing account
/// reads as null.
/// </para>
/// </remarks>
[DefaultIndex]
public sealed class ApiTokens_Overview : SparkView<VApiToken>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VApiToken>>> Map => s =>
        from token in s.Set<ApiToken>()
        select new VApiToken
        {
            Id = s.IdOf(token),
            Scope = token.Scope,
            Account = token.Account,
            AccountLogin = s.Load<Account>(token.Account)!.Login,
            AccountOwnerKey = s.Load<Account>(token.Account)!.OwnerKey,
            Provider = (EForgeProvider?)s.Load<Account>(token.Account)!.Provider,
            RepositoryIds = token.RepositoryIds,
            Description = token.Description,
            CreatedByUserId = token.CreatedByUserId,
            CreatedAtUtc = token.CreatedAtUtc,
            RevokedAtUtc = token.RevokedAtUtc,
        };
}

using System.Linq.Expressions;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Services;

/// <summary>
/// The public face of <see cref="IRowSecurity"/>, closed over one entity type.
/// <para>
/// It is a thin delegation on purpose: every decision stays in <see cref="RowSecurity"/>, including
/// the per-request memo that bounds hook invocations to one per <c>(type, action)</c>. A second
/// implementation with its own memo would double hook invocations on any request that reached both
/// a controller and <c>/spark</c>, against RavenDB's 30-requests-per-session cap — the very cap the
/// memo exists to protect (#239). Sharing it is the reason this delegates rather than reimplements.
/// </para>
/// </summary>
/// <remarks>
/// Constructed by hand rather than through <c>[Inject]</c>/<c>[Register]</c>: both generators skip
/// open generic types, and an attribute that silently does nothing is worse than none — the class
/// would compile, resolve, and null-reference on first use. Registered explicitly in
/// <c>AddSparkCore</c> for the same reason.
/// </remarks>
internal sealed partial class SparkRowRule<T> : ISparkRowRule<T> where T : class
{
    [Inject] private readonly IRowSecurity rowSecurity;
    [Inject] private readonly IActionsResolver actionsResolver;
    [Inject] private readonly ISparkSession session;

    public Task<IReadOnlyList<T>> ApplyAsync(
        IQueryable<T> query, string action, CancellationToken cancellationToken = default)
        => ApplyAsync<T>(query, action, cancellationToken);

    public async Task<IReadOnlyList<TResult>> ApplyAsync<TResult>(
        IQueryable<TResult> query, string action, CancellationToken cancellationToken = default)
        where TResult : class
    {
        // Pushdown first, so a scoped type reads its own rows rather than the whole collection. It
        // is an optimization only — ComposeRowFilterAsync declines silently for a projection or a
        // constant predicate, and FilterAsync below is what actually enforces the rule.
        var composed = (IQueryable<TResult>)(await rowSecurity
            .ComposeRowFilterAsync(query, typeof(T), typeof(TResult), action)).Queryable;

        var rows = await MaterializeAsync(session, composed, cancellationToken);

        var visible = await rowSecurity.FilterAsync(
            session, rows, typeof(T), typeof(TResult), action);

        return [.. visible.Cast<TResult>()];
    }

    public Task<bool> IsAllowedAsync(string action, T entity, CancellationToken cancellationToken = default)
        => rowSecurity.IsAllowedAsync(typeof(T), action, entity);

    public Task<IReadOnlyCollection<string>?> GetProtectedAttributesAsync(
        string action, T entity, CancellationToken cancellationToken = default)
        => actionsResolver.Resolve<T>().GetProtectedAttributesAsync(action, entity);

    public async Task<Expression<Func<T, bool>>?> GetFilterAsync(
        string action, CancellationToken cancellationToken = default)
        => (Expression<Func<T, bool>>?)await rowSecurity.GetFilterExpressionAsync(typeof(T), action);

    /// <summary>
    /// Materializes through the provider (D15 rule 3), which awaits a query of its own and enumerates an in-memory
    /// one (a test double, a pre-materialized list), which has no async form.
    /// </summary>
    private static async Task<IReadOnlyList<object>> MaterializeAsync<TResult>(
        ISparkSession session, IQueryable<TResult> query, CancellationToken cancellationToken)
        where TResult : class
        => [.. await session.ToListAsync(query, cancellationToken)];
}

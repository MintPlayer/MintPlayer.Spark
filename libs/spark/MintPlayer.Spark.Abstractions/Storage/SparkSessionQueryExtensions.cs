namespace MintPlayer.Spark.Abstractions.Storage;

/// <summary>
/// The async operators apps call besides <see cref="ISparkSession.ToListAsync{T}"/> and
/// <see cref="ISparkSession.CountAsync{T}"/> (#756 A1), on any store.
/// </summary>
/// <remarks>
/// Each is composed over the session's own execution: a first reads one row (<c>Take(1)</c>), a single reads two, and
/// an any counts one. So every provider's rewrites apply, as they do to <c>ToListAsync</c>: RavenDB's id rewriting and
/// view projection, the relational join rewriting and hydration, and the request budget. They extend the session, not
/// <see cref="IQueryable{T}"/>, so they never meet RavenDB's or EF Core's own extensions of the same names. A filter
/// goes on the query (<c>session.AnyAsync(query.Where(…))</c>), as it does for <c>ToListAsync</c>.
/// </remarks>
public static class SparkSessionQueryExtensions
{
    /// <summary>The query's first result, or the default of <typeparamref name="T"/> when it has none.</summary>
    public static async Task<T?> FirstOrDefaultAsync<T>(this ISparkSession session, IQueryable<T> query, CancellationToken cancellationToken = default)
        => (await session.ToListAsync(query.Take(1), cancellationToken)).FirstOrDefault();

    /// <summary>The query's first result.</summary>
    /// <exception cref="InvalidOperationException">The query has no result.</exception>
    public static async Task<T> FirstAsync<T>(this ISparkSession session, IQueryable<T> query, CancellationToken cancellationToken = default)
    {
        var rows = await session.ToListAsync(query.Take(1), cancellationToken);
        return rows.Count > 0 ? rows[0] : throw NoResult();
    }

    /// <summary>Whether the query has a result. It counts, so no row is read.</summary>
    public static async Task<bool> AnyAsync<T>(this ISparkSession session, IQueryable<T> query, CancellationToken cancellationToken = default)
        => await session.CountAsync(query.Take(1), cancellationToken) > 0;

    /// <summary>The query's only result.</summary>
    /// <exception cref="InvalidOperationException">The query has no result, or more than one.</exception>
    public static async Task<T> SingleAsync<T>(this ISparkSession session, IQueryable<T> query, CancellationToken cancellationToken = default)
    {
        var rows = await session.ToListAsync(query.Take(2), cancellationToken);
        return rows.Count switch
        {
            1 => rows[0],
            0 => throw NoResult(),
            _ => throw MoreThanOne(),
        };
    }

    /// <summary>The query's only result, or the default of <typeparamref name="T"/> when it has none.</summary>
    /// <exception cref="InvalidOperationException">The query has more than one result.</exception>
    public static async Task<T?> SingleOrDefaultAsync<T>(this ISparkSession session, IQueryable<T> query, CancellationToken cancellationToken = default)
    {
        var rows = await session.ToListAsync(query.Take(2), cancellationToken);
        return rows.Count switch
        {
            0 => default,
            1 => rows[0],
            _ => throw MoreThanOne(),
        };
    }

    private static InvalidOperationException NoResult() => new("The query has no result.");

    private static InvalidOperationException MoreThanOne() => new("The query has more than one result.");
}

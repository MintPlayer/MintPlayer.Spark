using System.Reflection;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Replication.Projection;

/// <summary>Every row of a collection, and its digest over a projection (reconciliation, D8).</summary>
internal static class ReplicaRows
{
    private static readonly MethodInfo LoadAllOf = typeof(ReplicaRows).GetMethod(nameof(LoadAllTypedAsync), BindingFlags.NonPublic | BindingFlags.Static)!;

    /// <summary>
    /// Every row of <paramref name="type"/>. A query with no filter: on RavenDB a collection query, read from the
    /// collection itself, which needs no index and is never stale.
    /// </summary>
    public static Task<IReadOnlyList<object>> LoadAllAsync(ISparkSession session, Type type, CancellationToken cancellationToken)
        => (Task<IReadOnlyList<object>>)LoadAllOf.MakeGenericMethod(type).Invoke(null, [session, cancellationToken])!;

    /// <summary>The digest of <paramref name="entity"/>: each pair is (source property name, the entity's property holding it).</summary>
    public static string Digest(object entity, IEnumerable<(string Source, PropertyInfo Property)> members)
        => ReplicaDigest.Row(members.Select(m => new KeyValuePair<string, object?>(m.Source, AccessorCache.GetGetter(m.Property)(entity))));

    private static async Task<IReadOnlyList<object>> LoadAllTypedAsync<T>(ISparkSession session, CancellationToken cancellationToken) where T : class
        => (await session.ToListAsync(session.Query<T>(), cancellationToken)).Cast<object>().ToList();
}

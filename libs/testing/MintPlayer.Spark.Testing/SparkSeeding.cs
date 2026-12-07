using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Seeds a store and returns once every query sees the seed (#777 S5): the neutral form of the old driver's
/// <c>SeedAsync</c>, which asked RavenDB to hold the save until the indexes it touched caught up.
/// </summary>
/// <remarks>
/// <para>
/// The session records the collections it writes (<see cref="ISparkSession.BeforeStore"/> and
/// <see cref="ISparkSession.BeforeDelete"/> fire for every entity, whoever put it in the session), in the final save and
/// in any save the seed makes itself, then waits on those
/// collections alone (<see cref="ISparkStore.WaitForConsistencyAsync"/>), as a request's own write does. RavenDB waits on
/// the indexes over them, so a view over another collection is not waited on. Relational stores and the in-memory store
/// are current at commit and return at once.
/// </para>
/// <para>
/// ⚠️ An errored or disabled index is not waited on, as in a request: the query on it fails instead, with RavenDB's
/// own error. A paused index costs the whole <c>timeout</c>, and then throws.
/// </para>
/// </remarks>
public static class SparkSeeding
{
    /// <summary>How long a seed waits for the reads to catch up when the caller names no bound.</summary>
    public static TimeSpan DefaultTimeout { get; } = TimeSpan.FromMinutes(1);

    /// <summary>
    /// Runs <paramref name="seed"/> in a session of its own on the <see cref="ISparkStore"/> of
    /// <paramref name="services"/>, saves it, and returns once every query sees what it wrote.
    /// </summary>
    /// <exception cref="TimeoutException">An index over a written collection was still behind after
    /// <paramref name="timeout"/>.</exception>
    public static async Task SeedAsync(
        IServiceProvider services,
        Func<ISparkSession, Task> seed,
        TimeSpan? timeout = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(seed);

        var store = services.GetRequiredService<ISparkStore>();
        using var session = store.OpenSession();
        var collections = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Record(object entity)
        {
            if (session.GetCollectionName(entity.GetType()) is { Length: > 0 } collection)
                collections.Add(collection);
        }

        // Before the seed runs: a seed that saves inside its lambda writes then, and its collections are waited on too.
        session.BeforeStore += Record;
        session.BeforeDelete += Record;
        try
        {
            await seed(session);
            await session.SaveChangesAsync(cancellationToken);
        }
        finally
        {
            session.BeforeStore -= Record;
            session.BeforeDelete -= Record;
        }

        if (collections.Count == 0)
            return;

        var bound = timeout ?? DefaultTimeout;
        string? behind = null;
        Exception? reason = null;
        var caughtUp = await store.WaitForConsistencyAsync(
            session,
            collections,
            bound,
            (exception, index, _) =>
            {
                behind = index;
                reason = exception;
            },
            cancellationToken);
        if (!caughtUp)
            throw new TimeoutException(
                $"The seed was saved, but index {behind ?? "(unknown)"} over [{string.Join(", ", collections)}] was still behind it after {bound}.",
                reason);
    }
}

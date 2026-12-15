using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Apps.Services;

/// <summary>
/// #857 (<c>docs/apps_webhooks_PRD.md</c> D42): runs an owner's change to an App or a webhook as one unit of work, and runs
/// it again on what is stored now when its save loses to a concurrent write. The delivery engine writes an endpoint after
/// every delivery (its failure streak and last success, in a save of its own after the delivery's), so an edit made just
/// then used to answer 409 "changed meanwhile". A request carries no version, so the retry does exactly what the request
/// would have done a moment later, and the engine's write is kept: the retry reads the endpoint again rather than saving
/// the stale copy.
/// </summary>
internal static class StaleWriteRetry
{
    /// <summary>The attempts, after which a document that keeps changing still answers the caller's conflict.</summary>
    internal const int Attempts = 5;

    /// <summary>
    /// Runs <paramref name="unit"/> with optimistic concurrency on. <paramref name="unit"/> loads what it changes and saves
    /// it, in <paramref name="session"/> and nowhere else: <c>Clear()</c> forgets a failed attempt's copies and writes (a
    /// ping and its outbox message included), so nothing of it is left to send twice.
    /// </summary>
    internal static async Task<WebhookResult<T>> RunAsync<T>(ISparkSession session, Func<Task<WebhookResult<T>>> unit, string conflict)
    {
        IDisposable? budget = null;
        try
        {
            for (var attempt = 1; ; attempt++)
            {
                session.OptimisticConcurrency = true;
                try
                {
                    return await unit();
                }
                catch (SparkStoreConcurrencyException) when (attempt < Attempts)
                {
                    session.Clear();
                    // The first attempt keeps the session's request budget, which catches a load per item; a retry reads
                    // everything again, and Clear() keeps the count.
                    budget ??= session.IgnoreMaxRequests();
                }
                catch (SparkStoreConcurrencyException)
                {
                    return WebhookResult<T>.Conflict(conflict);
                }
            }
        }
        finally
        {
            budget?.Dispose();
        }
    }
}

using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Authorization.Identity;

/// <summary>
/// Creates, checks and ends <see cref="SignInSession"/>s (<c>docs/sign_in_sessions_PRD.md</c>).
/// </summary>
/// <remarks>
/// <para>
/// Every read is by id or by the user's prefix, never through an index, so a session that ended is gone for the very next
/// request. Each call has a store session of its own: an endpoint's request budget is not spent here.
/// </para>
/// <para>
/// <b>No cache, and still one read for a screen of tiles</b> (D20). Requests of one session that come in while its check is
/// under way share that check. Nothing is kept after it, so no process goes on accepting a session that another one ended.
/// Ending a session lets go of a check under way, after the delete: who asks from then on reads again.
/// </para>
/// <para>
/// <b>Ending takes no cancellation token</b> (D8). The framework hands over the request's, and a tab that is closed right
/// after signing out would leave the session in place.
/// </para>
/// </remarks>
[Register(ServiceLifetime.Singleton)]
[Register(typeof(ISparkSignInSessions), ServiceLifetime.Singleton, Forward = true)]
internal sealed partial class SignInSessionStore : ISparkSignInSessions
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IEnumerable<ISparkSignInSessionListener> listeners;
    [Inject] private readonly ILogger<SignInSessionStore> logger;

    private readonly ConcurrentDictionary<string, Lazy<Task<bool>>> checks = new(StringComparer.Ordinal);

    private const int PageSize = 256;
    private const int MaxAttempts = 5;

    /// <summary>Starts a session and answers its id, for the cookie.</summary>
    public async Task<string> CreateAsync(string userId, string? startedWith, DateTimeOffset now, TimeSpan ticketLifetime, CancellationToken cancellationToken)
    {
        var sessionId = SignInSessionIds.NewSessionId();
        var document = new SignInSession
        {
            Id = SignInSessionIds.For(userId, sessionId),
            UserId = userId,
            StartedWith = startedWith,
            CreatedAtUtc = now.UtcDateTime,
            ExpiresAtUtc = (now + ticketLifetime * 2).UtcDateTime,
        };
        using var session = store.OpenSession();
        await session.StoreAsync(document, string.Empty, document.Id.Value, cancellationToken);
        await session.SaveChangesAsync(cancellationToken);
        return sessionId;
    }

    /// <summary>
    /// Whether the session still exists. One that is used is kept: its end date moves once the cookie could be renewed past
    /// it, which is a write in about every <paramref name="ticketLifetime"/>.
    /// </summary>
    public async Task<bool> IsActiveAsync(string userId, string sessionId, DateTimeOffset now, TimeSpan ticketLifetime)
    {
        var id = SignInSessionIds.For(userId, sessionId).Value;
        var check = checks.GetOrAdd(id, _ => new(() => ReadAsync(id, userId, now, ticketLifetime)));
        try
        {
            return await check.Value;
        }
        finally
        {
            checks.TryRemove(new(id, check));
        }
    }

    private async Task<bool> ReadAsync(string id, string userId, DateTimeOffset now, TimeSpan ticketLifetime)
    {
        using var session = store.OpenSession();
        // An update of a document that was deleted meanwhile must fail, never bring it back (D7).
        session.OptimisticConcurrency = true;
        if (await session.LoadAsync<SignInSession>(id) is not { } document
            || !string.Equals(document.UserId, userId, StringComparison.OrdinalIgnoreCase)
            || document.ExpiresAtUtc is not { } expires
            || expires <= now.UtcDateTime)
        {
            return false;
        }

        if (expires > (now + ticketLifetime).UtcDateTime)
            return true;

        document.ExpiresAtUtc = (now + ticketLifetime * 2).UtcDateTime;
        try
        {
            await session.SaveChangesAsync();
            return true;
        }
        catch (SparkStoreConcurrencyException)
        {
            // Another request moved the date, or ended the session. Which one is read again, not assumed.
            using var again = store.OpenSession();
            return await again.LoadAsync<SignInSession>(id) is { ExpiresAtUtc: { } end } && end > now.UtcDateTime;
        }
    }

    /// <summary>Ends one session. One that is gone already is fine.</summary>
    public Task EndAsync(string userId, string sessionId)
    {
        var id = SignInSessionIds.For(userId, sessionId).Value;
        return EndAsync(async session => await session.LoadAsync<SignInSession>(id) is { } document ? [document] : []);
    }

    /// <summary>Ends every session of the user (D10, D11).</summary>
    public Task EndAllAsync(string userId)
        => EndAsync(session => session.LoadStartingWithAsync<SignInSession>(SignInSessionIds.Prefix(userId), 0, PageSize), more: true);

    /// <summary>Ends the user's sessions that <paramref name="startedWith"/> says were started with what was removed (D12).</summary>
    public async Task EndStartedWithAsync(string userId, Func<string?, bool> startedWith)
    {
        string? after = null;
        while (true)
        {
            IReadOnlyList<SignInSession> page;
            using (var session = store.OpenSession())
                page = await session.LoadStartingWithAsync<SignInSession>(SignInSessionIds.Prefix(userId), 0, PageSize, after);
            foreach (var found in page.Where(s => startedWith(s.StartedWith)))
                await EndAsync(async session => await session.LoadAsync<SignInSession>(found.Id.Value) is { } document ? [document] : []);
            if (page.Count < PageSize)
                return;
            after = page[^1].Id.Value;
        }
    }

    private async Task EndAsync(Func<ISparkSession, Task<IReadOnlyList<SignInSession>>> find, bool more = false)
    {
        for (var failed = 0; ;)
        {
            string[] ended;
            try
            {
                using var session = store.OpenSession();
                var documents = await find(session);
                if (documents.Count == 0)
                    return;
                ended = [.. documents.Select(d => d.Id.Value)];
                foreach (var document in documents)
                    session.Delete(document);
                await session.SaveChangesAsync();
            }
            catch (SparkStoreConcurrencyException) when (++failed < MaxAttempts)
            {
                // Somebody else ended or extended one of them: look again at what is left.
                continue;
            }

            foreach (var id in ended)
            {
                checks.TryRemove(id, out _);
                Tell(id);
            }
            if (!more)
                return;
        }
    }

    private void Tell(string id)
    {
        foreach (var listener in listeners)
        {
            try
            {
                listener.SessionEnded(id);
            }
            catch (Exception exception)
            {
                // The session has ended; what follows it checks again by itself.
                LogListenerFailed(logger, exception, listener.GetType().Name);
            }
        }
    }

    [LoggerMessage(EventId = 7330, Level = LogLevel.Warning, Message = "{Listener} failed on a sign-in session that ended.")]
    private static partial void LogListenerFailed(ILogger logger, Exception exception, string listener);
}

namespace MintPlayer.Spark.Abstractions.Authentication;

/// <summary>
/// The sign-in session a request came in with (<c>docs/sign_in_sessions_PRD.md</c>), set by Spark's cookie handler once the
/// session was found to exist. What outlives a request, such as a socket, keeps it to ask again.
/// </summary>
public interface ISparkSignInSessionFeature
{
    /// <summary>The session document's id. It holds a hash, and signs nobody in.</summary>
    string SessionId { get; }

    /// <summary>Whether the session still exists now.</summary>
    Task<bool> IsActiveAsync(CancellationToken cancellationToken = default);
}

/// <summary>Ends sign-in sessions. Implemented by the Authorization package.</summary>
/// <remarks>
/// A new security stamp already ends all of a user's sessions when it is saved through <c>UserManager</c>, so most code never
/// needs this. It is for an app that wants somebody signed out without changing anything about the account.
/// </remarks>
public interface ISparkSignInSessions
{
    /// <summary>Signs the user out on every device, this one included, from the next request on.</summary>
    Task EndAllAsync(string userId);
}

/// <summary>Told when a sign-in session ends in this process, so that what is open for it can close at once.</summary>
public interface ISparkSignInSessionListener
{
    /// <param name="sessionId">As <see cref="ISparkSignInSessionFeature.SessionId"/>.</param>
    void SessionEnded(string sessionId);
}

/// <summary>
/// Why a sign-in cookie was refused: its session has ended, or it is from before sessions were kept. An ordinary event, which
/// is logged as such, and not as a credential that somebody tampered with.
/// </summary>
public sealed class SparkSignInEndedException() : Exception("The sign-in session of this cookie has ended.");

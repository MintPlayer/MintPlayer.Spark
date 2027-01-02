namespace MintPlayer.Spark.Abstractions.Authentication;

/// <summary>
/// Whether the person at the keyboard proved who they are a short while ago: by signing in, or since then with their password
/// or a passkey. For what a stolen session must not be able to do, such as adding a way to sign in
/// (<c>docs/sign_in_sessions_PRD.md</c> D14). Implemented by the Authorization package.
/// </summary>
/// <remarks>
/// In an Actions class or a custom action, <see cref="RequireAsync"/> is enough: the client shows its dialog on the refusal
/// and sends the request again.
/// </remarks>
public interface ISparkReauthentication
{
    /// <summary>Whether the proof is recent enough (<c>SparkAuthenticationOptions.AccountChangeMaxAge</c>, 15 minutes by default).</summary>
    Task<bool> IsRecentAsync();

    /// <summary>The same with a time of the caller's own, for something stricter.</summary>
    Task<bool> IsWithinAsync(TimeSpan maxAge);

    /// <exception cref="SparkReauthenticationRequiredException">It isn't.</exception>
    async Task RequireAsync()
    {
        if (!await IsRecentAsync())
            throw new SparkReauthenticationRequiredException();
    }
}

/// <summary>
/// The action asks for a recent proof of who the user is. Answered <b>403</b> with the error
/// <c>reauthentication_required</c>, on which <c>@mintplayer/ng-spark</c> asks for the proof and sends the request again.
/// </summary>
public sealed class SparkReauthenticationRequiredException() : Exception(SparkReauthenticationRequiredException.Code)
{
    public const string Code = "reauthentication_required";
}

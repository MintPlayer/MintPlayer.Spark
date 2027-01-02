using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Exceptions;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Builds <see cref="ClientOperationEnvelope"/>-wrapped responses for action
/// endpoints. Endpoints route their success / error / retry paths through
/// <see cref="Envelope"/> so the wire shape is uniform.
/// </summary>
internal static class ClientResult
{
    /// <remarks>
    /// A 204 may carry no body, and Kestrel throws on the write after the work is done: the browser then reports a failed
    /// request for a delete that happened (#803, again on <c>po/delete</c> in #851). So a 204 with nothing to say is answered
    /// without a body, which every client reads as "done, nothing to report"; one that carries client operations (a hook
    /// that notified on its way out) is answered 200, so they still arrive.
    /// </remarks>
    public static IResult Envelope(IClientAccessor client, object? result, int statusCode)
        => statusCode == StatusCodes.Status204NoContent
            ? result is null && client.Operations.Count == 0
                ? Results.StatusCode(StatusCodes.Status204NoContent)
                : Json(client, result, StatusCodes.Status200OK)
            : Json(client, result, statusCode);

    private static IResult Json(IClientAccessor client, object? result, int statusCode)
        => Results.Json(
            new ClientOperationEnvelope
            {
                Result = result,
                Operations = client.Operations,
            },
            statusCode: statusCode);

    /// <summary>
    /// 449 retry envelope. Production flow pushes the retry operation onto the accessor
    /// via <c>RetryAccessor.Action()</c> before unwinding, so the operation is already in
    /// the envelope when this method runs. Falls back to building from the exception's
    /// fields when not — covers user code that throws <see cref="SparkRetryActionException"/>
    /// directly without going through <c>IRetryAccessor</c>.
    /// </summary>
    /// <summary>
    /// Refuse the request in the envelope shape, using the uniform denial contract.
    /// </summary>
    /// <remarks>
    /// See <c>SparkDenial</c> for why denied, unknown-type and not-found are deliberately
    /// indistinguishable (security-audit M-3). Every envelope endpoint must refuse through
    /// here rather than hand-rolling a status, or the shapes drift apart and the oracle
    /// comes back.
    /// </remarks>
    public static IResult EnvelopeRefusal(IClientAccessor client, HttpContext httpContext)
    {
        var (body, statusCode) = Endpoints.SparkDenial.Refuse(httpContext);
        return Envelope(client, body, statusCode);
    }

    /// <summary>
    /// A submitted action the actions class disabled (#460, D13): <c>403</c>, naming the action, so a
    /// client can tell it apart from a missing row (404), a malformed request (400) and a throttle (429).
    /// </summary>
    public static IResult ActionDisabled(IClientAccessor client, SparkActionDisabledException ex)
        => Envelope(client, new { error = ex.Message, action = ex.ActionName }, StatusCodes.Status403Forbidden);

    /// <summary>What the user asked for needs a recent proof of who they are (#919 D14): <c>403</c>, on which the client asks for it.</summary>
    public static IResult ReauthenticationRequired(IClientAccessor client, Abstractions.Authentication.SparkReauthenticationRequiredException ex)
        => Envelope(client, new { error = ex.Message }, StatusCodes.Status403Forbidden);

    /// <summary>
    /// A write refused by a business quota (#460, M12): <c>429</c> in the envelope, with a
    /// <c>Retry-After</c> header (whole seconds, rounded up) when the exception knows it.
    /// </summary>
    public static IResult Throttled(IClientAccessor client, HttpContext httpContext, Abstractions.SparkThrottledException ex)
    {
        int? seconds = ex.RetryAfter is { } after ? (int)Math.Ceiling(Math.Max(0, after.TotalSeconds)) : null;
        if (seconds is { } s)
            httpContext.Response.Headers.RetryAfter = s.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return Envelope(client, new { error = ex.Message, retryAfterSeconds = seconds }, StatusCodes.Status429TooManyRequests);
    }

    /// <summary>
    /// The 409 a concurrency conflict is answered with, in the envelope (#467, D15/D18): whether the
    /// row <c>changed</c> or was <c>deleted</c> since it was loaded, and the message naming the rows of
    /// a bulk refusal. Never the exception's own message, which carries change vectors.
    /// </summary>
    public static IResult ConcurrencyConflict(IClientAccessor client, Exception? exception = null)
    {
        var conflict = exception as SparkConcurrencyException;
        return Envelope(client, new
        {
            error = "Concurrency conflict",
            reason = conflict?.Reason ?? SparkConcurrencyException.Changed,
            message = conflict?.UserMessage,
        }, StatusCodes.Status409Conflict);
    }

    public static IResult Retry(IClientAccessor client, SparkRetryActionException ex)
    {
        if (!client.Operations.Any(o => o is RetryOperation))
        {
            ((ClientAccessor)client).PushRetry(
                ex.Step, ex.Title, ex.Options, ex.DefaultOption, ex.PersistentObject, ex.RetryMessage,
                ex.ClientMethod, ex.Arguments, ex.Cancellable);
        }
        return Envelope(client, null, 449);
    }
}

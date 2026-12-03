using System.Text.Json;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>
/// The app's half of an upload session (D34 of docs/mercator_PRD.md, §5.15): what a part is, where it is kept, and what
/// the commit does. The library owns the session: its user, its routes, its batches, its idle sweep. Register one with
/// <c>spark.AddUploadSessions(s =&gt; s.AddHandler&lt;THandler&gt;())</c>; it is resolved per request (scoped).
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item>A part must be idempotent: a client retries a batch whose answer it lost, so the same name may arrive twice
/// with the same bytes.</item>
/// <item>Nothing a handler does with a batch counts until <see cref="FlushAsync"/>: when a part is refused or its length
/// differs from its declaration, the library answers without flushing.</item>
/// <item>The sweeper calls <see cref="AbortAsync"/> outside any request, so it may not rely on the current user.</item>
/// </list>
/// </remarks>
public interface ISparkUploadSessionHandler
{
    /// <summary>The kind the client names when it opens a session, such as <c>mercator.drawing</c>.</summary>
    string Kind { get; }

    /// <summary>
    /// Checks an opening for <paramref name="session"/>'s user and target. A success's state is kept with the session
    /// and comes back on every later call; its body goes to the client.
    /// </summary>
    Task<SparkUploadResult> OpenAsync(SparkUploadSessionInfo session, JsonElement data, CancellationToken cancellationToken);

    /// <summary>
    /// Takes one part: its content ends at its declared size. Null accepts it; a refusal answers the batch, unflushed.
    /// </summary>
    Task<SparkUploadResult?> ReceivePartAsync(SparkUploadSessionInfo session, SparkUploadPart part, CancellationToken cancellationToken);

    /// <summary>Stores what the batch's parts left pending, in one transaction if the handler likes. Null accepts the batch.</summary>
    Task<SparkUploadResult?> FlushAsync(SparkUploadSessionInfo session, CancellationToken cancellationToken);

    /// <summary>
    /// Makes the parts the target's content. A success ends the session; its body is the client's answer, and a retried
    /// commit gets it again. A refusal leaves the session open.
    /// </summary>
    Task<SparkUploadResult> CommitAsync(SparkUploadSessionInfo session, JsonElement data, CancellationToken cancellationToken);

    /// <summary>Drops what the session's parts stored: the client gave up, started over, or went idle.</summary>
    Task AbortAsync(SparkUploadSessionInfo session, CancellationToken cancellationToken);
}

/// <summary>A session as a handler sees it.</summary>
/// <param name="Id">The session's token, which the client sends.</param>
/// <param name="State">The handler's own state, as its open answered it.</param>
public sealed record SparkUploadSessionInfo(string Id, string Kind, string Target, string UserId, string? State, DateTime CreatedAtUtc);

/// <summary>One part of a batch: its name and size as the client declared them, its meta, and its bytes.</summary>
/// <param name="Content">Ends at <paramref name="Size"/>; it throws <see cref="InvalidDataException"/> when the part is shorter.</param>
public sealed record SparkUploadPart(string Name, long Size, JsonElement? Meta, Stream Content);

/// <summary>A handler's answer: a success with a body (and, for an open, its state), or a refusal.</summary>
public sealed class SparkUploadResult
{
    private SparkUploadResult(bool succeeded, int status, string? code, string? error, object? body, string? state)
    {
        Succeeded = succeeded;
        Status = status;
        Code = code;
        Error = error;
        Body = body;
        State = state;
    }

    public bool Succeeded { get; }

    /// <summary>The HTTP status: 200 for a success.</summary>
    public int Status { get; }

    /// <summary>A refusal's code, such as <c>quota.storage</c>, for the client to branch on.</summary>
    public string? Code { get; }

    /// <summary>A refusal's text, shown to the user.</summary>
    public string? Error { get; }

    /// <summary>A success's answer to the client, serialized as JSON.</summary>
    public object? Body { get; }

    /// <summary>An open's state for the session; a commit's replaces it.</summary>
    public string? State { get; }

    public static SparkUploadResult Success(object? body = null, string? state = null) => new(true, 200, null, null, body, state);

    public static SparkUploadResult Refused(int status, string code, string error)
    {
        if (status is < 400 or > 599) throw new ArgumentOutOfRangeException(nameof(status), status, "A refusal is a 4xx or 5xx status.");
        return new(false, status, code, error, null, null);
    }
}

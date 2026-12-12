using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>Where an upload session is in its life (D34 of docs/mercator_PRD.md, §5.15).</summary>
public enum SparkUploadSessionState
{
    /// <summary>Parts may arrive; a commit or an abort ends it.</summary>
    Open,
    /// <summary>The handler's commit succeeded. The session keeps its answer for a retried commit, then expires.</summary>
    Committed,
}

/// <summary>
/// An upload session (<c>sparkuploadsessions/{token}</c>): bound to its user, its kind (which names the app's handler)
/// and its target (what the upload is for, as the handler reads it). Its parts are the handler's: the session holds only
/// what the library needs to route and end it, so batches in flight at once never write it.
/// </summary>
/// <remarks>
/// The id is lower-cased (#536 D7), and so is the token. A session expires (<see cref="IExpiring"/>) a day after it went
/// idle, so its document goes even when the sweeper never ran; the sweeper aborts it through the handler before that.
/// </remarks>
[IdKind(SparkIdKind.Natural)]
public sealed partial class SparkUploadSession : IExpiring
{
    public const string CollectionPrefix = "sparkuploadsessions/";

    public static Id<SparkUploadSession> IdFor(string token) => Id<SparkUploadSession>.FromTrusted(CollectionPrefix + token);

    public Id<SparkUploadSession> Id { get; set; }

    public string Token { get; set; } = string.Empty;

    public string UserId { get; set; } = string.Empty;

    /// <summary>The handler's kind, such as <c>mercator.drawing</c>.</summary>
    public string Kind { get; set; } = string.Empty;

    /// <summary>What the upload is for, as the handler names it. One session per user, kind and target is open at a time.</summary>
    public string Target { get; set; } = string.Empty;

    /// <summary>The handler's own state for the session, as its open answered it.</summary>
    public string? HandlerState { get; set; }

    public SparkUploadSessionState State { get; set; }

    /// <summary>The commit's answer as JSON, which a retried commit gets again.</summary>
    public string? Result { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    /// <summary>When a batch last arrived, written at most once a minute: the sweeper aborts a session idle too long.</summary>
    public DateTime TouchedAtUtc { get; set; }

    public DateTime? ExpiresAtUtc { get; set; }
}

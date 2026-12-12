namespace MintPlayer.Spark.EditorHosting;

/// <summary>What a capture made: the content's reference and its size in bytes.</summary>
public sealed record EditorSnapshotCapture(string Reference, long Bytes);

/// <summary>
/// The application's side of a snapshot: its document's content. The library never reads the content; it keeps the
/// reference <see cref="CaptureAsync"/> returns and hands it back.
/// </summary>
public interface IEditorSnapshotContent
{
    /// <summary>Freezes the document's current content under a new reference. The reference must stay valid until <see cref="DeleteAsync"/>.</summary>
    Task<EditorSnapshotCapture> CaptureAsync(string documentKey, CancellationToken cancellationToken);

    /// <summary>Makes the captured content the document's current content. The captured content stays, so it can be restored again.</summary>
    Task RestoreAsync(string documentKey, string reference, CancellationToken cancellationToken);

    /// <summary>Removes captured content. Deleting a reference that is gone is not an error.</summary>
    Task DeleteAsync(string documentKey, string reference, CancellationToken cancellationToken);
}

/// <summary>What a snapshot call does, for <see cref="IEditorSnapshotAccess"/>.</summary>
public enum EditorSnapshotOperation
{
    List,
    Take,
    Rename,
    Restore,
    Delete,
}

public enum EditorSnapshotAccessOutcome
{
    Allowed,

    /// <summary>No signed-in user: 401.</summary>
    Unauthenticated,

    /// <summary>No such document, or not the caller's to know: 404.</summary>
    NotFound,

    /// <summary>Another editing session holds the document (the application's lease): 409 <c>lease</c>.</summary>
    Locked,
}

/// <summary>The answer to one access check. <paramref name="OwnerId"/> and <paramref name="UserId"/> are set when allowed.</summary>
public sealed record EditorSnapshotDecision(EditorSnapshotAccessOutcome Outcome, string? OwnerId = null, string? UserId = null)
{
    public static EditorSnapshotDecision Allow(string ownerId, string userId) => new(EditorSnapshotAccessOutcome.Allowed, ownerId, userId);
    public static readonly EditorSnapshotDecision Unauthenticated = new(EditorSnapshotAccessOutcome.Unauthenticated);
    public static readonly EditorSnapshotDecision NotFound = new(EditorSnapshotAccessOutcome.NotFound);
    public static readonly EditorSnapshotDecision Locked = new(EditorSnapshotAccessOutcome.Locked);
}

/// <summary>Who may do what to a document's snapshots: each application keeps its own rules.</summary>
public interface IEditorSnapshotAccess
{
    /// <param name="documentKey">The document, already checked to be a plain key (no slash).</param>
    /// <param name="operation">What the caller wants.</param>
    /// <param name="origin">The caller's editing session (its tab), for an application that has an editing lease; null when the call names none.</param>
    Task<EditorSnapshotDecision> AuthorizeAsync(string documentKey, EditorSnapshotOperation operation, string? origin, CancellationToken cancellationToken);
}

/// <summary>The owner's storage allowance, which an application counts snapshots in. Optional: without one, only the per-document cap applies.</summary>
public interface IEditorSnapshotQuota
{
    /// <summary>Whether <paramref name="ownerId"/> can store <paramref name="additionalBytes"/> more.</summary>
    Task<bool> HasRoomAsync(string ownerId, long additionalBytes, CancellationToken cancellationToken);
}

public sealed class EditorSnapshotOptions
{
    /// <summary>Snapshots kept per document, automatic ones included (Iconic's 20).</summary>
    public int MaxSnapshotsPerDocument { get; set; } = 20;

    /// <summary>A name is cut to this many characters.</summary>
    public int MaxNameLength { get; set; } = 100;

    /// <summary>The route the endpoints use when the application names none.</summary>
    public const string DefaultRoutePrefix = "/spark/editor/documents";

    /// <summary>
    /// The application's document route; the endpoints sit under <c>{RoutePrefix}/{key}/snapshots</c>. Read once, when the
    /// routes are mapped.
    /// </summary>
    public string RoutePrefix { get; set; } = DefaultRoutePrefix;

    /// <summary>Runs for every snapshot endpoint when the routes are mapped: the application's rate limits.</summary>
    public Action<Microsoft.AspNetCore.Builder.RouteHandlerBuilder>? ConfigureEndpoint { get; set; }
}

public sealed record TakeSnapshotRequest(string? Name, string? Origin);

public sealed record RenameSnapshotRequest(string? Name);

public sealed record RestoreSnapshotRequest(string? Origin);

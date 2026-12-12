using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.EditorHosting;

/// <summary>
/// Named snapshots of an edited document, with restore. The content belongs to the application
/// (<see cref="IEditorSnapshotContent"/>); this service keeps the snapshot documents, the cap per document and the
/// order of a restore. Every call asks <see cref="IEditorSnapshotAccess"/> first, so the application's ownership and
/// lease rules decide, and someone else's document answers 404.
/// </summary>
/// <remarks>
/// The snapshot documents go through Spark's <see cref="ISparkSession"/>, not a provider's own session, so the library
/// runs on any store Spark runs on. On RavenDB that is the request's own session, the one the application's content
/// writes through, so they share one unit of work.
/// </remarks>
[Register(ServiceLifetime.Scoped)]
public sealed partial class EditorSnapshotService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IEditorSnapshotContent content;
    [Inject] private readonly IEditorSnapshotAccess access;
    [Inject] private readonly IOptions<EditorSnapshotOptions> options;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly IServiceProvider services;

    /// <summary>A key is a single path segment: it is part of the snapshots' id prefix, so it never holds a slash.</summary>
    [GeneratedRegex(@"^[A-Za-z0-9_-]{1,64}$")]
    internal static partial Regex DocumentKey();

    [GeneratedRegex(@"^[0-9a-f]{32}$")]
    internal static partial Regex SnapshotKey();

    internal static string Prefix(string documentKey) => $"EditorSnapshots/{documentKey}/";

    private EditorSnapshotOptions Options => options.Value;

    public async Task<IResult> ListAsync(string key, CancellationToken ct)
    {
        var (_, error) = await AuthorizeAsync(key, EditorSnapshotOperation.List, null, ct);
        if (error is not null) return error;
        return TypedResults.Ok(await ListBodyAsync(key, ct));
    }

    /// <summary>Takes a snapshot of the document as it is stored now. The application's page saves first.</summary>
    public async Task<IResult> TakeAsync(string key, TakeSnapshotRequest? request, CancellationToken ct)
    {
        var (decision, error) = await AuthorizeAsync(key, EditorSnapshotOperation.Take, request?.Origin, ct);
        if (error is not null) return error;

        var existing = await LoadAllAsync(key, ct);
        if (existing.Count >= Options.MaxSnapshotsPerDocument) return CapReached();

        var name = Clean(request?.Name) ?? $"Version {existing.Count + 1}";
        var (snapshot, refusal) = await CaptureAsync(key, decision!, name, automatic: false, ct);
        if (refusal is not null) return refusal;

        await session.StoreAsync(snapshot!, snapshot!.Id, ct);
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(await ListBodyAsync(key, ct));
    }

    public async Task<IResult> RenameAsync(string key, string id, RenameSnapshotRequest? request, CancellationToken ct)
    {
        var (_, error) = await AuthorizeAsync(key, EditorSnapshotOperation.Rename, null, ct);
        if (error is not null) return error;
        var snapshot = await LoadAsync(key, id, ct);
        if (snapshot is null) return TypedResults.NotFound();
        var name = Clean(request?.Name);
        if (name is null) return Problem(400, "snapshot.name", "A snapshot needs a name.");

        snapshot.Name = name;
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(await ListBodyAsync(key, ct));
    }

    /// <summary>
    /// Restores a snapshot. The current content becomes an automatic snapshot first (<c>Before restore</c> and the date),
    /// so a restore never loses work and can itself be undone. Refused (409) when the document is at its cap, since
    /// that snapshot needs a place.
    /// </summary>
    public async Task<IResult> RestoreAsync(string key, string id, RestoreSnapshotRequest? request, CancellationToken ct)
    {
        var (decision, error) = await AuthorizeAsync(key, EditorSnapshotOperation.Restore, request?.Origin, ct);
        if (error is not null) return error;

        var all = await LoadAllAsync(key, ct);
        // Ids compare ignoring case: a relational store loads them lower case (#536 D7).
        var target = all.FirstOrDefault(s => string.Equals(s.Id, IdOf(key, id), StringComparison.OrdinalIgnoreCase));
        if (target is null) return TypedResults.NotFound();
        if (all.Count >= Options.MaxSnapshotsPerDocument) return CapReached();

        var name = $"Before restore {time.GetUtcNow().ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)}";
        var (before, refusal) = await CaptureAsync(key, decision!, name, automatic: true, ct);
        if (refusal is not null) return refusal;
        await session.StoreAsync(before!, before!.Id, ct);
        await session.SaveChangesAsync(ct);

        await content.RestoreAsync(key, target.Reference, ct);
        return TypedResults.Ok(await ListBodyAsync(key, ct));
    }

    public async Task<IResult> DeleteAsync(string key, string id, CancellationToken ct)
    {
        var (_, error) = await AuthorizeAsync(key, EditorSnapshotOperation.Delete, null, ct);
        if (error is not null) return error;
        var snapshot = await LoadAsync(key, id, ct);
        if (snapshot is null) return TypedResults.NoContent();

        // Content first: a failure leaves the snapshot listed, so the delete can be tried again.
        await content.DeleteAsync(key, snapshot.Reference, ct);
        session.Delete(snapshot);
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Deletes every snapshot of a document that is gone (its delete, or its owner's account deletion): the content, then
    /// the snapshot documents. No access check: the caller has already established the document is theirs to remove.
    /// </summary>
    public async Task DeleteAllAsync(string key, CancellationToken ct)
    {
        if (!DocumentKey().IsMatch(key)) return;
        foreach (var snapshot in await LoadAllAsync(key, ct))
        {
            await content.DeleteAsync(key, snapshot.Reference, ct);
            session.Delete(snapshot);
        }
        await session.SaveChangesAsync(ct);
    }

    // ---------------------------------------------------------------- helpers

    private async Task<(EditorSnapshotDecision? Decision, IResult? Error)> AuthorizeAsync(string key, EditorSnapshotOperation operation, string? origin, CancellationToken ct)
    {
        if (origin is { Length: > 64 }) return (null, Problem(400, "snapshot.origin", "An editing session is named in at most 64 characters."));
        if (!DocumentKey().IsMatch(key)) return (null, TypedResults.NotFound());
        var decision = await access.AuthorizeAsync(key, operation, origin, ct);
        return decision.Outcome switch
        {
            EditorSnapshotAccessOutcome.Allowed => (decision, null),
            EditorSnapshotAccessOutcome.Unauthenticated => (null, TypedResults.Unauthorized()),
            EditorSnapshotAccessOutcome.Locked => (null, TypedResults.Json(
                new { code = "lease", message = "The document is open for editing in another tab or on another device." },
                statusCode: StatusCodes.Status409Conflict)),
            _ => (null, TypedResults.NotFound()),
        };
    }

    /// <summary>Captures the content and stores nothing: refuses (413) and deletes the capture when the owner has no room for it.</summary>
    private async Task<(EditorSnapshot? Snapshot, IResult? Refusal)> CaptureAsync(string key, EditorSnapshotDecision decision, string name, bool automatic, CancellationToken ct)
    {
        var capture = await content.CaptureAsync(key, ct);
        if (services.GetService<IEditorSnapshotQuota>() is { } quota
            && !await quota.HasRoomAsync(decision.OwnerId!, capture.Bytes, ct))
        {
            await content.DeleteAsync(key, capture.Reference, ct);
            return (null, Problem(413, "quota.storage", "There is no room in your storage for another snapshot. Delete something first."));
        }

        return (new EditorSnapshot
        {
            Id = IdOf(key, Guid.NewGuid().ToString("N")),
            DocumentKey = key,
            OwnerId = decision.OwnerId!,
            Name = name,
            CreatedAt = time.GetUtcNow(),
            CreatedBy = decision.UserId,
            Automatic = automatic,
            Bytes = capture.Bytes,
            Reference = capture.Reference,
        }, null);
    }

    private static string IdOf(string key, string id) => $"{Prefix(key)}{id}";

    private async Task<EditorSnapshot?> LoadAsync(string key, string id, CancellationToken ct)
        => SnapshotKey().IsMatch(id) ? await session.LoadAsync<EditorSnapshot>(IdOf(key, id), ct) : null;

    private async Task<List<EditorSnapshot>> LoadAllAsync(string key, CancellationToken ct)
        => (await session.LoadStartingWithAsync<EditorSnapshot>(Prefix(key), start: 0, pageSize: 1024, cancellationToken: ct))
            .OrderByDescending(s => s.CreatedAt)
            .ToList();

    private async Task<object> ListBodyAsync(string key, CancellationToken ct) => new
    {
        snapshots = (await LoadAllAsync(key, ct)).Select(s => new
        {
            id = s.Id![Prefix(key).Length..],
            name = s.Name,
            createdAt = s.CreatedAt,
            automatic = s.Automatic,
            bytes = s.Bytes,
        }),
        maxSnapshots = Options.MaxSnapshotsPerDocument,
    };

    private string? Clean(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var trimmed = name.Trim();
        return trimmed[..Math.Min(trimmed.Length, Options.MaxNameLength)];
    }

    private IResult CapReached()
        => Problem(409, "quota.snapshots", $"A document keeps at most {Options.MaxSnapshotsPerDocument} snapshots. Delete one first.");

    private static IResult Problem(int status, string code, string message)
        => TypedResults.Json(new { code, message }, statusCode: status);
}

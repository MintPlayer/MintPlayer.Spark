using System.Globalization;
using Mercator.Entities;
using Mercator.LookupReferences;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// A paste of cut folders and drawings, or a drag (docs/mercator_drawing_folders_PRD.md S5): <paramref name="SourceIds"/>
/// into <paramref name="TargetFolderId"/>, or to the top level when it is null.
/// </summary>
public sealed record MoveRequest(string[]? SourceIds, string? TargetFolderId);

/// <summary>
/// The rules of a user's folders (docs/mercator_drawing_folders_PRD.md D2–D4), for every way a folder or a drawing is
/// filed: Spark's saves (<c>FolderActions</c>, <c>DrawingActions</c>) and Mercator's own endpoints. Every value reaches the
/// store as a parameter.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class FolderService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly MercatorAccess access;

    /// <summary>The longest folder name (D3).</summary>
    public const int MaxNameLength = 200;

    /// <summary>
    /// Why a folder id is refused, the same for a folder that does not exist and another user's (D2), so that a refusal
    /// never tells whether someone else's folder exists.
    /// </summary>
    public static readonly MercatorRefusal NoSuchFolder = new(404, "folder.missing", "That folder does not exist.");

    /// <summary>
    /// Whether two folder names are the same name (D3): ignoring case but not accents, as the file manager's
    /// <c>nameComparison: 'case-insensitive'</c> compares them (<c>localeCompare</c>, sensitivity <c>'accent'</c>).
    /// </summary>
    public static bool SameName(string a, string b)
        => CultureInfo.InvariantCulture.CompareInfo.Compare(a, b, CompareOptions.IgnoreCase) == 0;

    /// <summary>Why <paramref name="userId"/> may not make another folder, or null while one more fits the quota (D4).</summary>
    public async Task<MercatorRefusal?> NewFolderRefusalAsync(string userId, CancellationToken ct)
    {
        // Not stale: a folder made a moment ago must count, as for the drawing quota.
        var count = await session.CountAsync(session.Query<Folder>(DrawingService.IndexWait).Where(f => f.CreatedBy == userId), ct);
        var max = quotas.Value.MaxFolders;
        return count >= max ? new MercatorRefusal(409, "quota.folders", $"You have {count} folders, the most allowed is {max}. Delete one first.", count, max) : null;
    }

    /// <summary>
    /// Whether <paramref name="folderId"/> is a folder of <paramref name="ownerId"/>'s (D2) in <paramref name="scope"/>'s tree
    /// (docs/mercator_pcb_PRD.md D1). Null, the top level, is. A document of another collection under that id is not a
    /// folder: a typed load reads any document.
    /// </summary>
    public async Task<bool> IsOwnersFolderAsync(string? folderId, string ownerId, EMercatorFolderScope scope, CancellationToken ct)
    {
        if (folderId is null) return true;
        var folder = await session.LoadAsync<Folder>(folderId, ct);
        return folder is not null
            && folder.CreatedBy == ownerId
            && folder.Scope == scope
            && session.GetStoredCollectionName(folder) == session.GetCollectionName(typeof(Folder));
    }

    /// <summary>The tree a drawing of <paramref name="kind"/> is filed in: the PCB's for a PCB kind (PCB PRD D1).</summary>
    public static EMercatorFolderScope ScopeOf(EMercatorDrawingKind kind)
        => PcbKinds.IsPcb(kind) ? EMercatorFolderScope.Pcb : EMercatorFolderScope.Drawings;

    /// <summary>
    /// Why <paramref name="folder"/>'s name is refused among its sibling folders (D3), or null. The folder's own id is
    /// <paramref name="id"/> (null for a new one): its own name in another case is a rename.
    /// </summary>
    public async Task<MercatorRefusal?> NameRefusalAsync(Folder folder, string ownerId, string? id, CancellationToken ct)
    {
        var parentId = folder.ParentId;
        var siblings = await session.ToListAsync(
            session.Query<Folder>(DrawingService.IndexWait).Where(f => f.CreatedBy == ownerId && f.ParentId == parentId), ct);
        // At the top level the two trees sit side by side: a name is unique within its own tree (PCB PRD D1).
        return siblings.Any(s => s.Id != id && s.Scope == folder.Scope && SameName(s.Name, folder.Name))
            ? new MercatorRefusal(409, "folder.name", $"A folder named \"{folder.Name}\" already exists here.", folder.Name)
            : null;
    }

    /// <summary>Every folder of <paramref name="ownerId"/>'s, by id: at most the folder quota (D4), so one request.</summary>
    private async Task<Dictionary<string, Folder>> FoldersOfAsync(string ownerId, CancellationToken ct)
        => (await session.ToListAsync(session.Query<Folder>(DrawingService.IndexWait).Where(f => f.CreatedBy == ownerId), ct))
            .ToDictionary(f => f.Id!, StringComparer.OrdinalIgnoreCase);

    private static bool SameId(string? a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Whether <paramref name="folderId"/> is <paramref name="ancestorId"/> or sits below it. The walk ends at the top, or
    /// after as many steps as there are folders, so parents that loop never hang it.
    /// </summary>
    private static bool IsAtOrBelow(string? folderId, string ancestorId, IReadOnlyDictionary<string, Folder> folders)
    {
        var at = folderId;
        for (var steps = 0; at is not null && steps <= folders.Count; steps++)
        {
            if (SameId(at, ancestorId)) return true;
            at = folders.GetValueOrDefault(at)?.ParentId;
        }
        return false;
    }

    /// <summary>
    /// <c>POST /api/mercator/library/move</c>: a paste of cut folders and drawings, or a drag (S5). All or nothing. Every
    /// item and the target are the caller's (D2); a folder never goes into itself or below it (D5); a folder's name stays
    /// unique among the target's folders (D3). Three requests, however many items: the caller's folders, one batch load of
    /// the drawings, and the save.
    /// </summary>
    public async Task<IResult> MoveAsync(MoveRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var sources = (request.SourceIds ?? []).Where(id => !string.IsNullOrEmpty(id)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var max = quotas.Value.MaxDrawings + quotas.Value.MaxFolders;
        if (sources.Count == 0 || sources.Count > max)
            return new MercatorRefusal(400, "move.sources", $"Move 1 to {max} items at a time.", max).ToResult();

        var folders = await FoldersOfAsync(userId, ct);
        // A target or an item that is not the caller's answers 404, as for a drawing (D26), so ids of other users' folders
        // and drawings don't leak.
        string? target = null;
        if (request.TargetFolderId is { } targetId)
        {
            if (!folders.TryGetValue(targetId, out var targetFolder)) return TypedResults.NotFound();
            target = targetFolder.Id;
        }

        var moved = sources.Where(folders.ContainsKey).Select(id => folders[id]).ToList();
        if (moved.Find(folder => IsAtOrBelow(target, folder.Id!, folders)) is { } cycle)
            return new MercatorRefusal(400, "folder.cycle", $"\"{cycle.Name}\" can't be moved into itself or a folder inside it.", cycle.Name).ToResult();

        // D3 among the target's folders after the move: each moved folder against the folders that stay there and against
        // the other moved folders. Names that already clash among the staying ones are not this move's to refuse. At the top
        // level the two trees sit side by side, so only the moved folders' own tree counts (PCB PRD D1).
        var scope = moved.Count > 0 ? moved[0].Scope : EMercatorFolderScope.Drawings;
        var staying = folders.Values.Where(f => SameId(f.ParentId, target) && !moved.Contains(f) && f.Scope == scope).ToList();
        for (var i = 0; i < moved.Count; i++)
        {
            if (staying.Concat(moved.Skip(i + 1)).FirstOrDefault(other => SameName(other.Name, moved[i].Name)) is not null)
                return new MercatorRefusal(409, "folder.name", $"A folder named \"{moved[i].Name}\" already exists there.", moved[i].Name).ToResult();
        }

        var drawingIds = sources.Where(id => !folders.ContainsKey(id)).ToList();
        var drawings = new List<Drawing>(drawingIds.Count);
        if (drawingIds.Count > 0)
        {
            var loaded = await session.LoadAsync<Drawing>(drawingIds, ct);
            // A typed load reads a document of any collection: another user's folder is no drawing.
            var collection = session.GetCollectionName(typeof(Drawing));
            foreach (var id in drawingIds)
            {
                if (loaded.GetValueOrDefault(id) is not { } drawing
                    || !MercatorAccess.CanEdit(drawing, userId)
                    || session.GetStoredCollectionName(drawing) != collection)
                    return TypedResults.NotFound();
                drawings.Add(drawing);
            }
        }

        // One tree per move, the target's (PCB PRD D1): a drawing never lands among PCB parts, nor a PCB folder among drawings.
        var scopes = moved.Select(f => f.Scope).Concat(drawings.Select(d => ScopeOf(d.Kind))).Distinct().ToList();
        if (scopes.Count > 1 || (target is not null && scopes.Count == 1 && folders[target].Scope != scopes[0]))
            return new MercatorRefusal(400, "move.scope", "Drawings and PCB designs or parts each stay in their own folders.").ToResult();

        foreach (var folder in moved) folder.ParentId = target;
        foreach (var drawing in drawings) drawing.FolderId = target;
        await session.SaveChangesAsync(ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Q3 (b): deleting a folder deletes everything inside it. In the request's session, for the folder's own commit, it
    /// deletes the folders below <paramref name="folderId"/> and every drawing filed in it or below it, in two requests
    /// however many there are. It returns the drawings, whose content goes after the commit, as a drawing's own delete has
    /// it (<c>DrawingActions.OnAfterDeleteAsync</c>).
    /// </summary>
    /// <remarks>
    /// The drawings are deleted directly, as an account's are (<c>MercatorAccountDeletionHandler</c>), not through Spark's
    /// delete of each: that runs a commit per row, and the folder's delete is one commit.
    /// </remarks>
    internal async Task<IReadOnlyList<string>> DeleteInsideAsync(string folderId, string ownerId, CancellationToken ct)
    {
        var (folders, drawings) = await LibraryForDeleteAsync(ownerId, ct);
        var below = folders.Values.Where(f => !SameId(f.Id, folderId) && IsAtOrBelow(f.Id, folderId, folders)).ToList();
        var inside = drawings.Where(d => IsAtOrBelow(d.FolderId, folderId, folders)).ToList();

        // A folder selected together with one above it is deleted twice in the session; RavenDB takes that, and Spark's
        // own delete of it replaces this one.
        foreach (var drawing in inside) session.Delete(drawing);
        foreach (var folder in below) session.Delete(folder);
        return inside.Select(d => d.Id!).ToList();
    }

    private readonly Dictionary<string, (Dictionary<string, Folder> Folders, List<Drawing> Drawings)> libraries = new(StringComparer.Ordinal);

    /// <summary>
    /// The owner's folders and drawings, read once per request. Spark's bulk delete runs every selected folder's
    /// before-delete in one session before its one commit (#460 D18): read per folder, 15 folders would spend the
    /// session's 30 requests. Nothing else writes them in between, and what this request deletes is deleted again harmlessly.
    /// </summary>
    private async Task<(Dictionary<string, Folder> Folders, List<Drawing> Drawings)> LibraryForDeleteAsync(string ownerId, CancellationToken ct)
    {
        if (libraries.TryGetValue(ownerId, out var library)) return library;
        var folders = await FoldersOfAsync(ownerId, ct);
        var drawings = await session.ToListAsync(session.Query<Drawing>(DrawingService.IndexWait).Where(MercatorAccess.StoredFor(ownerId)), ct);
        return libraries[ownerId] = (folders, drawings);
    }
}

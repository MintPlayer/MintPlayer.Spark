using System.Globalization;
using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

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

    /// <summary>The longest folder name (D3).</summary>
    public const int MaxNameLength = 200;

    /// <summary>
    /// Why a folder id is refused, the same for a folder that does not exist and another user's (D2), so that a refusal
    /// never tells whether someone else's folder exists.
    /// </summary>
    public const string NoSuchFolder = "That folder does not exist.";

    /// <summary>
    /// Whether two folder names are the same name (D3): ignoring case but not accents, as the file manager's
    /// <c>nameComparison: 'case-insensitive'</c> compares them (<c>localeCompare</c>, sensitivity <c>'accent'</c>).
    /// </summary>
    public static bool SameName(string a, string b)
        => CultureInfo.InvariantCulture.CompareInfo.Compare(a, b, CompareOptions.IgnoreCase) == 0;

    /// <summary>Why <paramref name="userId"/> may not make another folder, or null while one more fits the quota (D4).</summary>
    public async Task<string?> NewFolderRefusalAsync(string userId, CancellationToken ct)
    {
        // Not stale: a folder made a moment ago must count, as for the drawing quota.
        var count = await session.CountAsync(session.Query<Folder>(DrawingService.IndexWait).Where(f => f.CreatedBy == userId), ct);
        var max = quotas.Value.MaxFolders;
        return count >= max ? $"You have {count} folders, the most allowed is {max}. Delete one first." : null;
    }

    /// <summary>
    /// Whether <paramref name="folderId"/> is a folder of <paramref name="ownerId"/>'s (D2). Null, the top level, is. A
    /// document of another collection under that id is not a folder: a typed load reads any document.
    /// </summary>
    public async Task<bool> IsOwnersFolderAsync(string? folderId, string ownerId, CancellationToken ct)
    {
        if (folderId is null) return true;
        var folder = await session.LoadAsync<Folder>(folderId, ct);
        return folder is not null
            && folder.CreatedBy == ownerId
            && session.GetStoredCollectionName(folder) == session.GetCollectionName(typeof(Folder));
    }

    /// <summary>
    /// Why <paramref name="folder"/>'s name is refused among its sibling folders (D3), or null. The folder's own id is
    /// <paramref name="id"/> (null for a new one): its own name in another case is a rename.
    /// </summary>
    public async Task<string?> NameRefusalAsync(Folder folder, string ownerId, string? id, CancellationToken ct)
    {
        var parentId = folder.ParentId;
        var siblings = await session.ToListAsync(
            session.Query<Folder>(DrawingService.IndexWait).Where(f => f.CreatedBy == ownerId && f.ParentId == parentId), ct);
        return siblings.Any(s => s.Id != id && SameName(s.Name, folder.Name))
            ? $"A folder named \"{folder.Name}\" already exists here."
            : null;
    }
}

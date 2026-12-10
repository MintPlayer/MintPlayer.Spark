using System.Linq.Expressions;
using System.Runtime.CompilerServices;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Actions;

namespace Mercator.Actions;

/// <summary>
/// A folder of a user's drawing library (docs/mercator_drawing_folders_PRD.md D1–D4). Like a drawing, it is its creator's:
/// its <c>CreatedBy</c>, which History stamps. Only the owner sees and changes it, and an administrator sees every one.
/// </summary>
public partial class FolderActions : DefaultPersistentObjectActions<Folder>, IBeforeSave<Folder>, IBeforeDelete<Folder>, IAfterDelete<Folder>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly FolderService folders;
    [Inject] private readonly DrawingService drawings;

    /// <summary>
    /// The drawings a delete took with it, from its before-delete to its after-delete. Spark passes the same context to
    /// both; its <c>Facts</c> are stored in an outbox document, which is no place for a hundred ids.
    /// </summary>
    private static readonly ConditionalWeakTable<DeleteContext, IReadOnlyList<string>> deletedDrawings = new();

    /// <summary>
    /// Q3 (b): the folder's delete takes everything inside it, in the same commit: the folders below it and their owner's
    /// drawings filed in any of them. Spark runs this after its gates (the Delete right and the row filter).
    /// </summary>
    public async ValueTask OnBeforeDeleteAsync(Folder entity, DeleteContext context)
    {
        if (entity.CreatedBy is not { } owner) return;
        deletedDrawings.AddOrUpdate(context, await folders.DeleteInsideAsync(context.Id, owner, CancellationToken.None));
    }

    /// <summary>The deleted drawings' content, after the commit, as for a drawing deleted on its own.</summary>
    public async ValueTask OnAfterDeleteAsync(Folder entity, DeleteContext context)
    {
        if (!deletedDrawings.TryGetValue(context, out var ids)) return;
        foreach (var id in ids)
            await drawings.DeleteContentAsync(id, CancellationToken.None);
    }

    /// <summary>The owner's folders, every action alike (D2). WITH CHECK holds a create to the same rule.</summary>
    public override async Task<Expression<Func<Folder, bool>>?> GetRowFilterAsync(string action)
    {
        if (await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        return userId is null ? f => false : f => f.CreatedBy == userId;
    }

    /// <summary>
    /// A folder's rules on every Spark save (D2–D4): its name is trimmed and holds 1 to 200 characters, and no sibling
    /// folder has it; a new folder fits the quota and sits in a folder of its owner's; and an edit never moves it.
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Folder entity, SaveContext context)
    {
        // A create is the caller's; an administrator's edit keeps the owner History stamped. Without either, WITH CHECK
        // refuses the save: the row filter passes nothing to an anonymous caller.
        if ((entity.CreatedBy ?? access.UserId) is not { } owner) return;
        var ct = CancellationToken.None;

        entity.Name = entity.Name.Trim();
        if (entity.Name.Length is 0 or > FolderService.MaxNameLength)
            throw new SparkValidationException($"A folder's name has 1 to {FolderService.MaxNameLength} characters.", nameof(Folder.Name));

        if (context.IsNew)
        {
            if (await folders.NewFolderRefusalAsync(owner, ct) is { } full)
                throw new SparkValidationException(full);
            if (!await folders.IsOwnersFolderAsync(entity.ParentId, owner, ct))
                throw new SparkValidationException(FolderService.NoSuchFolder, nameof(Folder.ParentId));
        }
        else if (entity.ParentId != (context.Before as Folder)?.ParentId)
        {
            // A move is the move endpoint's, which also refuses a move into the folder itself or below it (D5, S5).
            throw new SparkValidationException("A folder is moved with Cut and Paste, not by editing it.", nameof(Folder.ParentId));
        }

        if (await folders.NameRefusalAsync(entity, owner, context.Id ?? entity.Id, ct) is { } taken)
            throw new SparkValidationException(taken, nameof(Folder.Name));
    }
}

using System.Linq.Expressions;
using System.Runtime.CompilerServices;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;

namespace Mercator.Actions;

/// <summary>
/// A folder of a user's drawing library (docs/mercator_drawing_folders_PRD.md D1–D4). Like a drawing, it is its creator's:
/// its <c>CreatedBy</c>, which History stamps. Only the owner sees and changes it, and an administrator sees every one.
/// </summary>
public partial class FolderActions : DefaultPersistentObjectActions<Folder>, IBeforeSave<Folder>, IBeforeDelete<Folder>, IAfterDelete<Folder>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly FolderService folders;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly ITranslationsLoader? translations;
    [Inject] private readonly MintPlayer.Spark.Abstractions.Authorization.IPermissionService permissions;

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

    /// <summary>
    /// The caller's own folders, for the file manager on My drawings (docs/mercator_drawing_folders_PRD.md M4). An
    /// administrator's row filter lets every user's folders through, and those belong in no one's library. Source:
    /// "Custom.My_Folders".
    /// </summary>
    public Task<IQueryable<Folder>> My_Folders(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<Folder> query = userId is null
            ? Enumerable.Empty<Folder>().AsQueryable()
            // The drawings' tree only: the PCB has its own (PCB PRD D1). `!=`, as a folder stored before scopes has none.
            : session.Query<Folder>().Where(f => f.CreatedBy == userId && f.Scope != EMercatorFolderScope.Pcb);
        return Task.FromResult(query);
    }

    /// <summary>
    /// The caller's own PCB folders, for the file manager on the PCB lists (docs/mercator_pcb_PRD.md D1, F6, §5.4 L8): the PCB
    /// designs, symbols and footprints share one tree. None without a PCB right (D25). Source: "Custom.My_PcbFolders".
    /// </summary>
    public async Task<IQueryable<Folder>> My_PcbFolders(CustomQueryArgs args)
    {
        var userId = access.UserId;
        return userId is null || !await PcbKinds.MayAnyAsync(permissions, CancellationToken.None)
            ? Enumerable.Empty<Folder>().AsQueryable()
            : session.Query<Folder>().Where(f => f.CreatedBy == userId && f.Scope == EMercatorFolderScope.Pcb);
    }

    /// <summary>
    /// Past the folder quota (D4) a folder list no longer offers New and says why, as a drawing list does past its own
    /// (#735). Asked at load for a query's result, and at submit for New, which a create past the quota then fails with
    /// 403; the before-save hook would refuse it too.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await folders.NewFolderRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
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
            throw new MercatorRefusal(400, "folder.nameLength", $"A folder's name has 1 to {FolderService.MaxNameLength} characters.", FolderService.MaxNameLength)
                .ToException(translations, nameof(Folder.Name));

        if (context.IsNew)
        {
            if (await folders.NewFolderRefusalAsync(owner, ct) is { } full)
                throw full.ToException(translations);
            // The PCB tree is the PCB's, behind its rights until P4 (PCB PRD D25): a PCB folder needs the right of a PCB kind.
            if (entity.Scope == EMercatorFolderScope.Pcb && !await PcbKinds.MayAnyAsync(permissions, ct))
                throw FolderService.NoSuchFolder.ToException(translations, nameof(Folder.ParentId));
            // In its parent's tree (PCB PRD D1): a folder's scope is set when it is made and never changes. The browser posts
            // it on a create (§5.4 L8: the file manager of the PCB lists makes PCB folders), and it must be the parent's.
            if (!await folders.IsOwnersFolderAsync(entity.ParentId, owner, entity.Scope, ct))
                throw FolderService.NoSuchFolder.ToException(translations, nameof(Folder.ParentId));
        }
        else if (context.Before is Folder before && entity.Scope != before.Scope)
        {
            throw new MercatorRefusal(400, "folder.scope", "A folder stays in its own tree.")
                .ToException(translations, nameof(Folder.Scope));
        }
        else if (entity.ParentId != (context.Before as Folder)?.ParentId)
        {
            // A move is the move endpoint's, which also refuses a move into the folder itself or below it (D5, S5).
            throw new MercatorRefusal(400, "folder.moveByEdit", "A folder is moved with Cut and Paste, not by editing it.")
                .ToException(translations, nameof(Folder.ParentId));
        }

        if (await folders.NameRefusalAsync(entity, owner, context.Id ?? entity.Id, ct) is { } taken)
            throw taken.ToException(translations, nameof(Folder.Name));
    }
}

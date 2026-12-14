using System.Linq.Expressions;
using Mercator.CustomActions;
using Mercator.Entities;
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
/// A drawing belongs to the user who made it (D26): its <c>CreatedBy</c>, which History stamps. Only the owner reads,
/// renames and deletes it through Spark, and an administrator sees every one. Spark's New makes a drawing on the list,
/// within the drawing quota (D29); the editor's <c>/api/mercator</c> makes one too, under the same quota.
/// </summary>
public partial class DrawingActions : DefaultPersistentObjectActions<Drawing>, IBeforeSave<Drawing>, IAfterDelete<Drawing>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly DrawingService drawings;
    [Inject] private readonly FolderService folders;
    [Inject] private readonly ITranslationsLoader? translations;

    /// <summary>
    /// A drawing is filed only into a folder of its owner's (docs/mercator_drawing_folders_PRD.md D2), on a create and on
    /// an edit that files it elsewhere. An administrator's edit is held to the drawing's owner, not to the administrator.
    /// A create under a parent, New in the open folder (D17), files the drawing into that parent: Spark resolved it from
    /// a sub-query of Folder's and read it through its gate, and the check below still holds it to the owner.
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Drawing entity, SaveContext context)
    {
        if (context.Operation == PersistentObjectOperation.New && context.PersistentObject.Parent?.Id is { } parentId)
            entity.FolderId = parentId;
        if (entity.FolderId is null || entity.FolderId == (context.Before as Drawing)?.FolderId) return;
        var owner = entity.CreatedBy ?? access.UserId;
        if (owner is null || !await folders.IsOwnersFolderAsync(entity.FolderId, owner, CancellationToken.None))
            throw FolderService.NoSuchFolder.ToException(translations, nameof(Drawing.FolderId));
    }

    /// <summary>
    /// The starter style drawing (styles PRD D46) is the one drawing that is not its creator's: everyone reads it, and
    /// nobody edits or deletes it, an administrator included. The system owns it, so no one passes the owner rule on it.
    /// </summary>
    public override async Task<Expression<Func<Drawing, bool>>?> GetRowFilterAsync(string action)
    {
        var reads = action is "Read" or "Query";
        var starter = MercatorStarter.DrawingId;
        if (await access.IsAdministratorAsync()) return reads ? null : d => d.Id != starter;
        var userId = access.UserId;
        if (userId is null) return reads ? d => d.Id == starter : d => false;
        return reads ? d => d.CreatedBy == userId || d.Id == starter : d => d.CreatedBy == userId;
    }

    /// <summary>
    /// Past the drawing quota or the storage quota (D29), New and New style drawing are withheld (#735, PRD §5.26): the
    /// list no longer offers them and says why above the grid. The list is asked at load, and New at submit, which a
    /// create past the quota then fails with 403. The file manager's Upload follows New (folders PRD D16); the API's
    /// create refuses each uploaded file past either quota.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await drawings.NewDrawingRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New", NewStyleDrawingAction.Name);
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }

    /// <summary>
    /// The create page, opened past the quota by its address: it says why above the form, and the save is refused
    /// (<see cref="OnDisableActionsAsync"/>).
    /// </summary>
    public override async Task OnNewAsync(SparkNewArgs args)
    {
        if (access.UserId is { } userId && await drawings.NewDrawingRefusalAsync(userId, args.CancellationToken) is { } refusal)
            args.PersistentObject.AddNotification(refusal.Say(translations), NotificationKind.Warning);
        // No base call (a hook owns the new object, D1), so the open folder's reference is filled here (folders PRD D17).
        args.FillParentReference();
    }

    /// <summary>The content head and its chunks live beside the drawing; they go with it.</summary>
    public async ValueTask OnAfterDeleteAsync(Drawing entity, DeleteContext context)
        => await drawings.DeleteContentAsync(context.Id, CancellationToken.None);

    /// <summary>The caller's own drawings, newest change first. Source: "Custom.My_Drawings".</summary>
    public Task<IQueryable<Drawing>> My_Drawings(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<Drawing> query = userId is null
            ? Enumerable.Empty<Drawing>().AsQueryable()
            : session.Query<Drawing>().Where(d => d.CreatedBy == userId);
        return Task.FromResult(query);
    }
}

using System.Linq.Expressions;
using Mercator.CustomActions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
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
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly ITranslationsLoader? translations;

    /// <summary>
    /// A drawing is filed only into a folder of its owner's (docs/mercator_drawing_folders_PRD.md D2), on a create and on
    /// an edit that files it elsewhere. An administrator's edit is held to the drawing's owner, not to the administrator.
    /// A create under a parent, New in the open folder (D17), files the drawing into that parent: Spark resolved it from
    /// a sub-query of Folder's and read it through its gate, and the check below still holds it to the owner.
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Drawing entity, SaveContext context)
    {
        // Spark's New makes a drawing; a PCB kind comes only from its own action, under its right and quota (PCB PRD D24, D25).
        if (context.Operation == PersistentObjectOperation.New && PcbKinds.IsPcb(entity.Kind))
            throw new SparkValidationException(TranslatedString.Create("New makes a drawing.", "Nouveau crée un dessin.", "Nieuw maakt een tekening."), nameof(Drawing.Kind));
        if (context.Operation == PersistentObjectOperation.New && context.PersistentObject.Parent?.Id is { } parentId)
            entity.FolderId = parentId;
        if (entity.FolderId is null || entity.FolderId == (context.Before as Drawing)?.FolderId) return;
        var owner = access.FolderOwnerOf(entity);
        if (owner is null || !await folders.IsOwnersFolderAsync(entity.FolderId, owner, FolderService.ScopeOf(entity.Kind), CancellationToken.None))
            throw FolderService.NoSuchFolder.ToException(translations, nameof(Drawing.FolderId));
    }

    /// <summary>
    /// The starter style drawing (styles PRD D46) is the one drawing that is not its creator's: everyone reads it, and
    /// nobody edits or deletes it, an administrator included. The system owns it, so no one passes the owner rule on it.
    /// </summary>
    public override async Task<Expression<Func<Drawing, bool>>?> GetRowFilterAsync(string action)
        => await access.RowFilterAsync(action is "Read" or "Query");

    /// <summary>
    /// Past the drawing quota or the storage quota (D29), New and New style drawing are withheld (#735, PRD §5.26): the
    /// list no longer offers them and says why above the grid. The list is asked at load, and New at submit, which a
    /// create past the quota then fails with 403. The file manager's Upload follows New (folders PRD D16); the API's
    /// create refuses each uploaded file past either quota.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        // A list offers what makes its own kinds only (PCB PRD D1): a PCB list its kind's action, and a list of drawings New and
        // New style drawing. At load only: each action checks its own kind, right and quota when it runs.
        var listed = KindListedBy(context.Query?.Name);
        if (context.Phase == DisableActionsPhase.Load && context.TargetKind == DisableActionsTargetKind.Query)
            target.DisableActions([.. MakingActions.Where(made => !PcbKinds.CountTogether(made.Kind, listed)).Select(made => made.Action)]);

        // The list's New button (a query), the create page (a new object) and the save: one rule, one notification (#734).
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await drawings.NewDrawingRefusalAsync(userId, listed, CancellationToken.None) is not { } refusal) return;

        target.DisableActions([.. MakingActions.Where(made => PcbKinds.CountTogether(made.Kind, listed)).Select(made => made.Action)]);
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }

    /// <summary>The actions that make a drawing, each with the kind it makes.</summary>
    private static readonly (string Action, EMercatorDrawingKind Kind)[] MakingActions =
    [
        ("New", EMercatorDrawingKind.Drawing),
        (NewStyleDrawingAction.Name, EMercatorDrawingKind.StyleDrawing),
        (PcbKinds.NewPcbDesign, EMercatorDrawingKind.PcbDesign),
        (PcbKinds.NewPcbSymbol, EMercatorDrawingKind.PcbSymbol),
        (PcbKinds.NewPcbFootprint, EMercatorDrawingKind.PcbFootprint),
    ];

    /// <summary>The kind a query lists: a PCB list's own, and Drawing for every other list of drawings.</summary>
    private static EMercatorDrawingKind KindListedBy(string? query) => query switch
    {
        nameof(My_PcbDesigns) => EMercatorDrawingKind.PcbDesign,
        nameof(My_PcbSymbols) => EMercatorDrawingKind.PcbSymbol,
        nameof(My_PcbFootprints) => EMercatorDrawingKind.PcbFootprint,
        _ => EMercatorDrawingKind.Drawing,
    };

    /// <summary>
    /// The quota is not said here: <see cref="OnDisableActionsAsync"/> is asked for the new object too, and its
    /// notification reaches the create page (#734).
    /// </summary>
    public override Task OnNewAsync(SparkNewArgs args)
    {
        // No base call (a hook owns the new object, D1), so the open folder's reference is filled here (folders PRD D17).
        args.FillParentReference();
        return Task.CompletedTask;
    }

    /// <summary>The content head and its chunks live beside the drawing; they go with it.</summary>
    public async ValueTask OnAfterDeleteAsync(Drawing entity, DeleteContext context)
        => await drawings.DeleteContentAsync(context.Id, CancellationToken.None);

    /// <summary>
    /// The caller's own drawings and style drawings, newest change first; the PCB kinds have lists of their own (PCB PRD D1).
    /// Source: "Custom.My_Drawings".
    /// </summary>
    public Task<IQueryable<Drawing>> My_Drawings(CustomQueryArgs args) => OwnAsync(EMercatorDrawingKind.Drawing);

    /// <summary>The caller's PCB designs (PCB PRD D1), for a caller with the right (D25). Source: "Custom.My_PcbDesigns".</summary>
    public Task<IQueryable<Drawing>> My_PcbDesigns(CustomQueryArgs args) => OwnAsync(EMercatorDrawingKind.PcbDesign);

    /// <summary>The caller's own schematic symbols (PCB PRD D6). Source: "Custom.My_PcbSymbols".</summary>
    public Task<IQueryable<Drawing>> My_PcbSymbols(CustomQueryArgs args) => OwnAsync(EMercatorDrawingKind.PcbSymbol);

    /// <summary>The caller's own footprints (PCB PRD D6). Source: "Custom.My_PcbFootprints".</summary>
    public Task<IQueryable<Drawing>> My_PcbFootprints(CustomQueryArgs args) => OwnAsync(EMercatorDrawingKind.PcbFootprint);

    /// <summary>The caller's drawings that count with <paramref name="kind"/>; none for a PCB kind without its right (D25).</summary>
    private async Task<IQueryable<Drawing>> OwnAsync(EMercatorDrawingKind kind)
    {
        var userId = access.UserId;
        if (userId is null || !await PcbKinds.MayAsync(permissions, kind, CancellationToken.None))
            return Enumerable.Empty<Drawing>().AsQueryable();
        return session.Query<Drawing>().Where(MercatorAccess.StoredFor(userId)).Where(PcbKinds.CountedWith(kind));
    }
}

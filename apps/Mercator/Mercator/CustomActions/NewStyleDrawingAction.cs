using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Actions;

namespace Mercator.CustomActions;

/// <summary>
/// "New style drawing" on My drawings (docs/mercator_styles_symbols_PRD.md D23): makes an empty style drawing for the
/// caller and opens it in the viewer. It counts against the drawing quota and the storage quota like any drawing (D29 of
/// the main PRD), and <c>DrawingActions.OnDisableActionsAsync</c> withholds it past them with New. In the open folder
/// it is made there (folders PRD D17).
/// </summary>
public partial class NewStyleDrawingAction : SparkCustomAction
{
    /// <summary>The action's name in actions.json and security.json: the class's, without "Action" (Spark's resolver).</summary>
    public const string Name = "NewStyleDrawing";

    /// <summary>The name a new style drawing starts with (D23: the drawing's name is its group); the user renames it.</summary>
    public const string DefaultName = "Style drawing";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingService drawings;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId) return;

        if (await drawings.NewDrawingRefusalAsync(userId, cancellationToken) is { } refusal)
        {
            manager.Client.Notify(refusal.Say(manager), NotificationKind.Warning);
            return;
        }

        // In the open folder (folders PRD D17): the query page sends it, and Spark has read it through its gate.
        var folderId = args.QueryParentType == nameof(Folder) ? args.QueryParent?.Id : null;
        var (drawing, _) = await drawings.MakeAsync(new CreateDrawingRequest(DefaultName, null, null, null, EMercatorDrawingKind.StyleDrawing, folderId), cancellationToken);
        if (drawing is null)
        {
            manager.Client.Notify("The style drawing could not be made.", NotificationKind.Error);
            return;
        }
        manager.Client.Navigate(DrawingService.ViewerPath(drawing.Id!["Drawings/".Length..]));
    }
}

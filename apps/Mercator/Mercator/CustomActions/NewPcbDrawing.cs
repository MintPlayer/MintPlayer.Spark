using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Actions;

namespace Mercator.CustomActions;

/// <summary>
/// What "New PCB design", "New schematic symbol" and "New footprint" do (docs/mercator_pcb_PRD.md D1, D6): an empty drawing
/// of the kind, for the caller, under the kind's right (D25) and quota (D24) and the storage quota, opened in the editor.
/// In the open folder it is made there (folders PRD D17). As <see cref="NewStyleDrawingAction"/>.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class NewPcbDrawing
{
    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly DrawingService drawings;

    public async Task MakeAsync(EMercatorDrawingKind kind, string name, CustomActionArgs args, CancellationToken cancellationToken)
    {
        if (access.UserId is not { } userId) return;
        // The right is Spark's to check before the action runs; asked again here, as the API's create does (D25).
        if (!await PcbKinds.MayAsync(permissions, kind, cancellationToken)) return;

        if (await drawings.NewDrawingRefusalAsync(userId, kind, cancellationToken) is { } refusal)
        {
            manager.Client.Notify(refusal.Say(manager), NotificationKind.Warning);
            return;
        }

        var folderId = args.QueryParentType == nameof(Folder) ? args.QueryParent?.Id : null;
        var (drawing, _) = await drawings.MakeAsync(new CreateDrawingRequest(name, null, null, null, kind, folderId), cancellationToken);
        if (drawing is null)
        {
            manager.Client.Notify("The drawing could not be made.", NotificationKind.Error);
            return;
        }
        manager.Client.Navigate(DrawingService.ViewerPath(drawing.Id!["Drawings/".Length..]));
    }
}

/// <summary>"New PCB design" on the PCB designs list (docs/mercator_pcb_PRD.md D1).</summary>
public partial class NewPcbDesignAction : SparkCustomAction
{
    /// <summary>The name a new design starts with; the user renames it.</summary>
    public const string DefaultName = "PCB design";

    [Inject] private readonly NewPcbDrawing maker;

    public override Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
        => maker.MakeAsync(EMercatorDrawingKind.PcbDesign, DefaultName, args, cancellationToken);
}

/// <summary>"New schematic symbol" on the symbols list (docs/mercator_pcb_PRD.md D6).</summary>
public partial class NewPcbSymbolAction : SparkCustomAction
{
    /// <summary>The name a new symbol starts with; the user renames it.</summary>
    public const string DefaultName = "Symbol";

    [Inject] private readonly NewPcbDrawing maker;

    public override Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
        => maker.MakeAsync(EMercatorDrawingKind.PcbSymbol, DefaultName, args, cancellationToken);
}

/// <summary>"New footprint" on the footprints list (docs/mercator_pcb_PRD.md D6).</summary>
public partial class NewPcbFootprintAction : SparkCustomAction
{
    /// <summary>The name a new footprint starts with; the user renames it.</summary>
    public const string DefaultName = "Footprint";

    [Inject] private readonly NewPcbDrawing maker;

    public override Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
        => maker.MakeAsync(EMercatorDrawingKind.PcbFootprint, DefaultName, args, cancellationToken);
}

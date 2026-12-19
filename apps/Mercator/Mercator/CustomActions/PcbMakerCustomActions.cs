using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;

namespace Mercator.CustomActions;

/// <summary>
/// "Make my own copy" on a maker's page (docs/mercator_pcb_quality_PRD.md Q-D21h): a shared maker, or one of the user's own, as a
/// new one that the user can change. The new one opens.
/// </summary>
public partial class CopyPcbMakerAction : SparkCustomAction
{
    /// <summary>The action's name in actions.json and security.json: the class's, without "Action" (Spark's resolver).</summary>
    public const string Name = "CopyPcbMaker";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly PcbMakerService makers;
    [Inject] private readonly IModelLoader models;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId || args.Parent?.Id is not { } id) return;
        if (await makers.NewMakerRefusalAsync(userId, cancellationToken) is { } refusal)
        {
            manager.Client.Notify(refusal.Say(manager), NotificationKind.Warning);
            return;
        }
        if (await makers.CopyAsync(id, userId, cancellationToken) is { } copy
            && models.GetEntityTypeByName(nameof(PcbMaker)) is { } type)
            manager.Client.Navigate(type.Id, copy.Id!);
    }
}

/// <summary>
/// "Share with everyone" on a maker's page, for an administrator: every user can choose it from then on. Of a user's own maker a
/// copy is shared, so the user keeps theirs.
/// </summary>
public partial class SharePcbMakerAction : SparkCustomAction
{
    public const string Name = "SharePcbMaker";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly PcbMakerService makers;
    [Inject] private readonly IModelLoader models;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId || args.Parent?.Id is not { } id || !await access.IsAdministratorAsync()) return;
        if (await makers.ShareAsync(id, userId, cancellationToken) is not { } shared) return;
        if (shared.Id != id && models.GetEntityTypeByName(nameof(PcbMaker)) is { } type)
            manager.Client.Navigate(type.Id, shared.Id!);
    }
}

/// <summary>"Stop sharing" on a maker's page, for an administrator: no new board can have it. Boards that do keep their numbers.</summary>
public partial class StopSharingPcbMakerAction : SparkCustomAction
{
    public const string Name = "StopSharingPcbMaker";

    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly PcbMakerService makers;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId || args.Parent?.Id is not { } id || !await access.IsAdministratorAsync()) return;
        await makers.StopSharingAsync(id, userId, cancellationToken);
    }
}

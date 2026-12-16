using System.Linq.Expressions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;

namespace Mercator.Actions;

/// <summary>
/// A user's PCB components (docs/mercator_pcb_PRD.md D6). Like a drawing, one is its creator's, and an administrator reads
/// every one. Who may see them at all is security.json's: until P4 only administrators (D25).
/// </summary>
public partial class PcbComponentActions : DefaultPersistentObjectActions<PcbComponent>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly PcbComponentService components;
    [Inject] private readonly ITranslationsLoader? translations;

    public override async Task<Expression<Func<PcbComponent, bool>>?> GetRowFilterAsync(string action)
    {
        var reads = action is "Read" or "Query";
        if (reads && await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        if (userId is null) return c => false;
        return c => c.CreatedBy == userId;
    }

    /// <summary>
    /// The caller's own components. An administrator's row filter lets every user's through, and those belong in no one's
    /// list. Source: "Custom.My_PcbComponents".
    /// </summary>
    public Task<IQueryable<PcbComponent>> My_PcbComponents(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<PcbComponent> query = userId is null
            ? Enumerable.Empty<PcbComponent>().AsQueryable()
            : session.Query<PcbComponent>().Where(c => c.CreatedBy == userId);
        return Task.FromResult(query);
    }

    /// <summary>
    /// Past the quota (D24) the list no longer offers New and says why, as the drawing list does past its own (#735); New
    /// is asked again at submit.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await components.NewComponentRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }
}

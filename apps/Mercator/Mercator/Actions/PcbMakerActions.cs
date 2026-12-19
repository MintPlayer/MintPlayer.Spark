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
/// The makers of circuit boards (docs/mercator_pcb_quality_PRD.md Q-D21h): the shared ones are everyone's to read and an
/// administrator's to change, and a user's own are theirs.
/// </summary>
public partial class PcbMakerActions : DefaultPersistentObjectActions<PcbMaker>, IBeforeSave<PcbMaker>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly PcbMakerService makers;
    [Inject] private readonly ITranslationsLoader? translations;

    public override async Task<Expression<Func<PcbMaker, bool>>?> GetRowFilterAsync(string action)
    {
        var userId = access.UserId;
        var administrator = await access.IsAdministratorAsync();
        // Spark asks this for a custom action too, by its name.
        switch (action)
        {
            case "Read" or "Query":
                // An administrator reads every one: a report may name a user's own.
                if (administrator) return null;
                return userId is null ? m => m.Shared : m => m.Shared || m.CreatedBy == userId;
            case CopyPcbMakerAction.Name:
                return userId is null ? m => false : m => m.Shared || m.CreatedBy == userId;
            case SharePcbMakerAction.Name:
                return administrator ? m => !m.Shared : m => false;
            case StopSharingPcbMakerAction.Name:
                return administrator ? m => m.Shared : m => false;
        }

        if (userId is null) return m => false;
        if (!administrator) return m => !m.Shared && m.CreatedBy == userId;
        var system = MercatorStarter.SystemOwner;
        // The seeder would bring a deleted one of Mercator's own back, so an administrator stops sharing it instead.
        return action == "Delete"
            ? m => m.CreatedBy != system && (m.Shared || m.CreatedBy == userId)
            : m => m.Shared || m.CreatedBy == userId || m.CreatedBy == system;
    }

    /// <summary>
    /// The makers a board can have: the shared ones and the caller's own. An administrator's row filter lets every user's
    /// through, and those belong in no one's list. Source: "Custom.My_PcbMakers".
    /// </summary>
    public Task<IQueryable<PcbMaker>> My_PcbMakers(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<PcbMaker> query = userId is null
            ? session.Query<PcbMaker>().Where(m => m.Shared)
            : session.Query<PcbMaker>().Where(m => m.Shared || m.CreatedBy == userId);
        return Task.FromResult(query);
    }

    /// <summary>The numbers' rules, on every Spark save. Whether a maker is shared changes by its own action, never by a save.</summary>
    public ValueTask OnBeforeSaveAsync(PcbMaker entity, SaveContext context)
    {
        entity.Shared = (context.Before as PcbMaker)?.Shared ?? false;
        try
        {
            PcbMakerService.Check(entity);
        }
        catch (MercatorRefusalException refused)
        {
            throw refused.ToValidation(translations);
        }
        return ValueTask.CompletedTask;
    }

    /// <summary>Past the quota the list no longer offers New and says why, as the code libraries' does.</summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await makers.NewMakerRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }
}

/// <summary>
/// The reports about makers (docs/mercator_pcb_quality_PRD.md Q-D21h): a user reads and deletes their own, an administrator
/// every one, and each new one reaches the administrators' bell.
/// </summary>
public partial class PcbMakerReportActions : DefaultPersistentObjectActions<PcbMakerReport>, IBeforeSave<PcbMakerReport>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly PcbMakerService makers;
    [Inject] private readonly ITranslationsLoader? translations;

    public override async Task<Expression<Func<PcbMakerReport, bool>>?> GetRowFilterAsync(string action)
    {
        if (action != "New" && await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        if (userId is null) return r => false;
        return r => r.CreatedBy == userId;
    }

    public async ValueTask OnBeforeSaveAsync(PcbMakerReport entity, SaveContext context)
    {
        try
        {
            PcbMakerService.Check(entity);
        }
        catch (MercatorRefusalException refused)
        {
            throw refused.ToValidation(translations);
        }
        if (context.IsNew) await makers.AnnounceAsync(entity, CancellationToken.None);
    }

    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await makers.NewReportRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }
}

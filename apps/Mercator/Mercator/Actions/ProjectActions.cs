using System.Linq.Expressions;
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
/// A user's projects (docs/mercator_pcb_PRD.md D21). Like a drawing, one is its creator's, and an administrator reads every
/// one. Deleting a project deletes none of its documents: its members are references, and nothing here follows them. Its cameras and exports go with it.
/// </summary>
public partial class ProjectActions : DefaultPersistentObjectActions<Project>, IBeforeSave<Project>, IAfterDelete<Project>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ProjectService projects;
    [Inject] private readonly ITranslationsLoader? translations;

    public override async Task<Expression<Func<Project, bool>>?> GetRowFilterAsync(string action)
    {
        var reads = action is "Read" or "Query";
        if (reads && await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        if (userId is null) return p => false;
        return p => p.CreatedBy == userId;
    }

    /// <summary>
    /// The caller's own projects. An administrator's row filter lets every user's through, and those belong in no one's list.
    /// Source: "Custom.My_Projects".
    /// </summary>
    public Task<IQueryable<Project>> My_Projects(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<Project> query = userId is null
            ? Enumerable.Empty<Project>().AsQueryable()
            : session.Query<Project>().Where(p => p.CreatedBy == userId);
        return Task.FromResult(query);
    }

    /// <summary>
    /// The members' rules (D21, §5.8 J1) on every Spark save: each row names one document, a document is listed once, there are at
    /// most 500, and each is the caller's own. A row the project already had may name a document deleted since.
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Project entity, SaveContext context)
    {
        var previous = context.Operation == PersistentObjectOperation.New ? null : (context.Before as Project)?.Members;
        if (await projects.CheckMembersAsync(entity.Members, previous, CancellationToken.None) is { } refusal)
            throw refusal.ToException(translations, nameof(Project.Members));
    }

    /// <summary>What the project has beside itself (docs/mercator_3d_views_PRD.md D9).</summary>
    public async ValueTask OnAfterDeleteAsync(Project entity, DeleteContext context)
    {
        session.Delete(typeof(ProjectImageSetup), ProjectImageSetup.IdOf(ProjectService.KeyOfId(context.Id)));
        await session.SaveChangesAsync(CancellationToken.None);
    }

    /// <summary>
    /// Past the quota (D24) the list no longer offers New and says why, as the component list does past its own; New is asked
    /// again at submit.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await projects.NewProjectRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }
}

using System.Linq.Expressions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using Raven.Client.Documents.Session;

namespace Mercator.Actions;

/// <summary>
/// A drawing belongs to the user who made it (D26): its <c>CreatedBy</c>, which History stamps. Only the owner reads,
/// renames and deletes it through Spark, and an administrator sees every one. Spark's New makes a drawing on the list,
/// within the drawing quota (D29); the editor's <c>/api/mercator</c> makes one too, under the same quota.
/// </summary>
public partial class DrawingActions : DefaultPersistentObjectActions<Drawing>, IAfterDelete<Drawing>
{
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly IAsyncDocumentSession session;
    [Inject] private readonly DrawingService drawings;

    public override async Task<Expression<Func<Drawing, bool>>?> GetRowFilterAsync(string action)
    {
        if (await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        return userId is null ? d => false : d => d.CreatedBy == userId;
    }

    /// <summary>Past the drawing quota (D29) New is refused: the create page shows the reason in its alert.</summary>
    public override async Task OnNewAsync(SparkNewArgs args)
    {
        if (access.UserId is { } userId && await drawings.DrawingQuotaRefusalAsync(userId, args.CancellationToken) is { } refusal)
            throw new SparkValidationException(refusal);
        // No base call: a hook owns the new object (D1), and the base only fills a sub-query parent's reference.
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

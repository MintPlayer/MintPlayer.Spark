using System.Linq.Expressions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using Raven.Client.Documents.Session;

namespace Mercator.Actions;

/// <summary>
/// A drawing belongs to the user who made it (D26). Only the owner reads, renames and deletes it through Spark, and an
/// administrator sees every one. The editor creates drawings through <c>/api/mercator</c>, so Spark's New is off
/// (security.json).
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
        return userId is null ? d => false : d => d.OwnerId == userId;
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
            : session.Query<Drawing>().Where(d => d.OwnerId == userId);
        return Task.FromResult(query);
    }
}

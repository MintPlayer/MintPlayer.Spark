using System.Linq.Expressions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;

namespace Mercator.Actions;

/// <summary>
/// A user's point clouds (docs/mercator_point_clouds_PRD.md D1). Like a drawing, one is its creator's. There is no New: a cloud is made by
/// opening its files in a project, where the browser makes the tiles.
/// </summary>
public partial class PointCloudActions : DefaultPersistentObjectActions<PointCloud>, IBeforeSave<PointCloud>, IAfterDelete<PointCloud>
{
    [Inject] private readonly IFileStore files;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ITranslationsLoader? translations;

    public override async Task<Expression<Func<PointCloud, bool>>?> GetRowFilterAsync(string action)
    {
        var reads = action is "Read" or "Query";
        if (reads && await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        if (userId is null) return c => false;
        return c => c.CreatedBy == userId;
    }

    /// <summary>
    /// The caller's own clouds. An administrator's row filter lets every user's through, and those belong in no one's list.
    /// Source: "Custom.My_PointClouds".
    /// </summary>
    public Task<IQueryable<PointCloud>> My_PointClouds(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<PointCloud> query = userId is null
            ? Enumerable.Empty<PointCloud>().AsQueryable()
            : session.Query<PointCloud>().Where(c => c.CreatedBy == userId);
        return Task.FromResult(query);
    }

    /// <summary>The slabs go with the cloud (field notes PRD D55): RavenDB's attachments went with the document, another store's objects are removed here.</summary>
    public async ValueTask OnAfterDeleteAsync(PointCloud entity, DeleteContext context)
    {
        if (entity.Id is { } id) await PointCloudService.DeleteStoredAsync(files, id, CancellationToken.None);
    }

    public ValueTask OnBeforeSaveAsync(PointCloud entity, SaveContext context)
    {
        if (PointCloudService.Check(entity) is { } refusal) throw refusal.ToException(translations, nameof(PointCloud.Name));
        return ValueTask.CompletedTask;
    }
}

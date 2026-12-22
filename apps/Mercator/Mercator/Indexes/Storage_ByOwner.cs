using System.Linq.Expressions;
using Mercator.Entities;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.EditorHosting;

namespace Mercator.Indexes;

/// <summary>
/// The bytes each account stores (docs/mercator_PRD.md §5.26, §5.44): its drawings' content and its snapshots' frozen
/// content, summed into one row per owner. The storage check of every save and open reads that row, where it used to
/// read the size of every drawing and every snapshot the owner has, through two automatic indexes. A RavenDB map-reduce
/// index, a <c>GROUP BY</c> view in SQL, a grouping in memory.
/// </summary>
/// <remarks>
/// It keeps the name of the native index it replaces (#756 M7, PRD D7): on RavenDB the deploy deletes the old
/// <c>Storage/ByOwner</c> and builds this view, and startup waits for that build. Eventually consistent like any index:
/// the checks that must count the write just made (a new drawing, an upload's finish, the usage a page shows after one)
/// wait for it, as they did before.
/// </remarks>
public sealed class Storage_ByOwner : SparkView<StorageByOwner>
{
    public override Expression<Func<ISparkViewSource, IQueryable<StorageByOwner>>> Map => s =>
        (from drawing in s.Set<Drawing>()
         where drawing.CreatedBy != null
         select new StorageByOwner { OwnerId = drawing.CreatedBy!, Bytes = drawing.ContentBytes })
        .Concat(
         from snapshot in s.Set<EditorSnapshot>()
         select new StorageByOwner { OwnerId = snapshot.OwnerId, Bytes = snapshot.Bytes })
        // The drawings' files (annotation PRD D17), and the account's own fonts and pen tables (D2, D15). An open upload's
        // file has no bytes yet, so it adds nothing until it is complete. Tiles are not here (D27).
        .Concat(
         from file in s.Set<DrawingFile>()
         select new StorageByOwner { OwnerId = file.OwnerId, Bytes = file.Bytes })
        .Concat(
         from asset in s.Set<MercatorUserAsset>()
         select new StorageByOwner { OwnerId = asset.OwnerId, Bytes = asset.Bytes })
        // The tiles of a point cloud (field notes PRD D55): 0 until its upload is committed, as a file's bytes are.
        .Concat(
         from cloud in s.Set<PointCloud>()
         where cloud.CreatedBy != null
         select new StorageByOwner { OwnerId = cloud.CreatedBy!, Bytes = cloud.TileBytes });

    public override Expression<Func<IEnumerable<StorageByOwner>, IEnumerable<StorageByOwner>>> Reduce => rows =>
        from r in rows
        group r by r.OwnerId into owner
        select new StorageByOwner { OwnerId = owner.Key, Bytes = owner.Sum(x => x.Bytes) };
}

/// <summary>One account's stored bytes, a row of <see cref="Storage_ByOwner"/>.</summary>
public class StorageByOwner
{
    public string OwnerId { get; set; } = string.Empty;
    public long Bytes { get; set; }
}

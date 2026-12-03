using Mercator.Entities;
using MintPlayer.Spark;
using MintPlayer.Spark.EditorHosting;

namespace Mercator.Indexes;

/// <summary>
/// The bytes each account stores (docs/mercator_PRD.md §5.26, §5.44): its drawings' content and its snapshots' frozen
/// content, summed into one row per owner. The storage check of every save and open reads that row, where it used to
/// read the size of every drawing and every snapshot the owner has, through two automatic indexes.
/// </summary>
/// <remarks>
/// Eventually consistent like any index: the checks that must count the write just made (a new drawing, an upload's
/// finish, the usage a page shows after one) wait for non-stale results, as they did before.
/// </remarks>
public class Storage_ByOwner : SparkMultiMapIndexCreationTask<StorageByOwner>
{
    public Storage_ByOwner()
    {
        AddMap<Drawing>(drawings => from drawing in drawings
                                    where drawing.CreatedBy != null
                                    select new StorageByOwner
                                    {
                                        OwnerId = drawing.CreatedBy!,
                                        Bytes = drawing.ContentBytes,
                                    });
        AddMap<EditorSnapshot>(snapshots => from snapshot in snapshots
                                            select new StorageByOwner
                                            {
                                                OwnerId = snapshot.OwnerId,
                                                Bytes = snapshot.Bytes,
                                            });

        Reduce = results => from result in results
                            group result by result.OwnerId into owner
                            select new StorageByOwner
                            {
                                OwnerId = owner.Key,
                                Bytes = owner.Sum(x => x.Bytes),
                            };
    }
}

/// <summary>One account's stored bytes, the reduce result of <see cref="Storage_ByOwner"/>.</summary>
public class StorageByOwner
{
    public string OwnerId { get; set; } = string.Empty;
    public long Bytes { get; set; }
}

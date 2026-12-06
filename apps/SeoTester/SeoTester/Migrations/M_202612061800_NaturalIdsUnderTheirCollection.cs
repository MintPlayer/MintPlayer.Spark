using System.Reflection;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Migrations;
using SeoTester.Entities;

namespace SeoTester.Migrations;

/// <summary>
/// Moves each <see cref="PageResult"/> and <see cref="CrawlFrontier"/> written under an id outside its collection
/// (<c>{siteId}/pages/{hash}</c>, <c>{runId}/frontier</c>) to the same id with its collection in front (#756 M9).
/// </summary>
/// <remarks>
/// <para>
/// A relational store keys a natural id by its collection's prefix (<c>pageresults/</c>), so the old ids were no ids of
/// their table there, and every write of a page failed on PostgreSQL. RavenDB keeps the collection in the document's
/// metadata and took any id, which is where the documents this moves were written.
/// </para>
/// <para>
/// Each document is copied under its new id and the old one deleted, in the same save. The copy keeps every field, the
/// expiry included, which the store stamps again on the save, so a page still expires 7 days after its fetch. A
/// <see cref="Reports.RunReport"/> is not moved: the report action prints it again when a member next asks for it, and the
/// old one expires.
/// Each batch has a session of its own, which keeps every session within RavenDB's request budget.
/// </para>
/// </remarks>
public partial class M_202612061800_NaturalIdsUnderTheirCollection : ISparkMigration
{
    public static long Version => 202612061800;
    public static string? Description => "Page results and crawl frontiers under their collection's id prefix";

    /// <summary>Documents moved per session.</summary>
    internal const int BatchSize = 100;

    private static readonly MethodInfo Clone = typeof(object).GetMethod(nameof(MemberwiseClone), BindingFlags.Instance | BindingFlags.NonPublic)!;

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ILogger<M_202612061800_NaturalIdsUnderTheirCollection> logger;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        var pages = await MoveAsync<PageResult>(PageResult.IdPrefix, cancellationToken);
        var frontiers = await MoveAsync<CrawlFrontier>(CrawlFrontier.IdPrefix, cancellationToken);
        logger.LogInformation("Moved {Pages} page results and {Frontiers} crawl frontiers under their collection's prefix", pages, frontiers);
    }

    private async Task<int> MoveAsync<T>(string prefix, CancellationToken cancellationToken) where T : class
    {
        var ids = new List<string>();
        using (var reader = store.OpenSession())
        {
            await foreach (var row in reader.StreamAsync(reader.Query<T>(), cancellationToken))
                if (row.Id is { Length: > 0 } id && !id.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    ids.Add(id);
        }

        var moved = 0;
        foreach (var batch in ids.Chunk(BatchSize))
        {
            using var session = store.OpenSession();
            foreach (var (id, entity) in await session.LoadAsync<T>(batch, cancellationToken))
            {
                if (entity is null)
                    continue;
                await session.StoreAsync(Clone.Invoke(entity, null)!, prefix + id, cancellationToken);
                session.Delete(entity);
                moved++;
            }
            await session.SaveChangesAsync(cancellationToken);
        }
        return moved;
    }
}

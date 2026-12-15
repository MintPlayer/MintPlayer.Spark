using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// Every document under an id prefix, a page at a time. Nothing caps how many files a drawing holds or how many fonts an
/// account has (D33: the storage is the only limit), so a list cannot assume one page is all of them.
/// </summary>
internal static class PrefixPages
{
    private const int PageSize = 256;

    public static async Task<List<T>> LoadAllAsync<T>(ISparkSession session, string prefix, CancellationToken ct) where T : class
    {
        var all = new List<T>();
        while (true)
        {
            var page = await session.LoadStartingWithAsync<T>(prefix, start: all.Count, pageSize: PageSize, cancellationToken: ct);
            all.AddRange(page);
            if (page.Count < PageSize) return all;
        }
    }
}

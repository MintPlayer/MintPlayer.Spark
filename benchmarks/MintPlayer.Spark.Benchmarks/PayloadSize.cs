using System.Text.Json;
using MintPlayer.Spark.Benchmarks.Fixture;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// <c>--payload-size</c> (docs/stj_source_generation_PRD.md, plan M0 step 6, T7): the size of B4's query page as the host
/// writes it, and how many bytes the four null cell fields (<c>objectId</c>, <c>breadcrumb</c>, <c>breadcrumbs</c>,
/// <c>typeHints</c>) take when written as <c>null</c>. Since T7 (D11) a cell leaves them out, so that column is what the
/// omission saves, and the page's size no longer contains it. Counted on the page's own objects, so a nested object's
/// fields of the same names are not counted.
/// </summary>
internal static class PayloadSize
{
    public static async Task<int> RunAsync()
    {
        await using var host = await BmHost.StartSeededAsync(BmData.RequestOrders);
        var options = host.JsonOptions;
        using var scope = host.Factory.CreateScope();
        var query = scope.ServiceProvider.GetRequiredService<IQueryLoader>().GetQuery(BmModel.OrdersQueryId)!;
        var page = await scope.ServiceProvider.GetRequiredService<IQueryExecutor>().ExecuteQueryAsync(query);

        var total = JsonSerializer.SerializeToUtf8Bytes(page, options).Length;

        // `,"name":null` per null field, in the options' naming policy.
        long Field(string clrName) => options.PropertyNamingPolicy?.ConvertName(clrName).Length ?? clrName.Length;
        long NullField(string clrName) => Field(clrName) + ",\"\":null".Length;

        long cells = 0, nullBytes = 0;
        foreach (var item in page.Items)
        {
            foreach (var cell in item.Values)
            {
                cells++;
                if (cell.ObjectId is null) nullBytes += NullField(nameof(cell.ObjectId));
                if (cell.Breadcrumb is null) nullBytes += NullField(nameof(cell.Breadcrumb));
                if (cell.Breadcrumbs is null) nullBytes += NullField(nameof(cell.Breadcrumbs));
                if (cell.TypeHints is null) nullBytes += NullField(nameof(cell.TypeHints));
            }
        }

        Console.WriteLine($"| Page | Rows | Cells | Bytes | Null cell fields, as `null` | Share |");
        Console.WriteLine($"|---|---:|---:|---:|---:|---:|");
        Console.WriteLine($"| `{BmModel.OrdersQueryId}` | {page.Items.Count} | {cells} | {total:N0} | {nullBytes:N0} | {100.0 * nullBytes / total:F1} % |");
        return 0;
    }
}

using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// <see cref="QueryResultProjector.Project"/> runs once per row and column of every query page. Each cell used to allocate
/// a closure and a delegate to find its attribute by name (#701, PRD finding F6).
/// </summary>
public class QueryResultProjectorAllocationTests
{
    private static object? sink;

    [Fact]
    public void A_cell_allocates_its_value_and_its_slot_and_nothing_else()
    {
        var row = new PersistentObject
        {
            Id = "Orders/1",
            Name = "Order",
            ObjectTypeId = Guid.Parse("11111111-2222-3333-4444-555555555555"),
            Attributes = [.. Enumerable.Range(0, 6).Select(i => new PersistentObjectAttribute { Name = $"A{i}", Value = "v" })],
        };
        var rows = TestSecuredRows.Of(row);
        var three = Columns(3);
        var six = Columns(6);

        var withThree = AllocatedBy(() => sink = QueryResultProjector.Project(rows, three, "Orders"));
        var withSix = AllocatedBy(() => sink = QueryResultProjector.Project(rows, six, "Orders"));
        var oneValue = AllocatedBy(static () => sink = new QueryResultItemValue { Key = "A0" });

        // Three more cells cost three values and three array slots of 8 bytes, per call.
        (withSix - withThree).Should().BeLessThanOrEqualTo(3 * (oneValue + Calls * 8));
    }

    private static QueryColumn[] Columns(int count)
        => [.. Enumerable.Range(0, count).Select(i => new QueryColumn { Name = $"A{i}", DataType = "string" })];

    private const int Calls = 100;

    private static long AllocatedBy(Action call)
    {
        call();
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < Calls; i++)
            call();
        return GC.GetAllocatedBytesForCurrentThread() - before;
    }
}

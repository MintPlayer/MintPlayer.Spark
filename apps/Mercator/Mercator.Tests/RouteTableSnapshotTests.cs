using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace Mercator.Tests;

/// <summary>
/// Mercator's route table against <c>RouteSnapshots/Mercator.txt</c>: every endpoint with its methods and whether it is
/// reachable anonymously. Drawings are private (D26), so no drawing route is; a new anonymous route is then a reviewed
/// diff. Set <c>SPARK_UPDATE_ROUTE_SNAPSHOT=1</c> to accept an intended change.
/// </summary>
/// <remarks>On whichever store <c>SPARK_TEST_DATABASE</c> names (#756 M7): the route table is the same on every one.</remarks>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class RouteTableSnapshotTests : SparkTestDriver
{
    [Fact]
    public Task Route_table_matches_the_committed_snapshot()
        => SparkAppRouteHost<global::Mercator.MercatorContext>.AssertSnapshotAsync(
            MercatorAppTest.Directory,
            Database,
            MercatorAppTest.Settings(Database, Path.Combine(Path.GetTempPath(), "mercator-route-tests-files")),
            "apps/Mercator/Mercator.Tests/RouteSnapshots/Mercator.txt");
}

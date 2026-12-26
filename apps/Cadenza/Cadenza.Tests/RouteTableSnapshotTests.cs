using Cadenza.Tests._Infrastructure;
using MintPlayer.Spark.Tests.Shared;

namespace Cadenza.Tests;

/// <summary>
/// Cadenza's route table against <c>RouteSnapshots/Cadenza.txt</c>: every endpoint with its methods and whether it is
/// reachable anonymously. A new public route is then a reviewed diff. Set <c>SPARK_UPDATE_ROUTE_SNAPSHOT=1</c> to accept
/// an intended change.
/// </summary>
[Collection(CadenzaHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class RouteTableSnapshotTests : SparkTestDriver
{
    [Fact]
    public Task Route_table_matches_the_committed_snapshot()
        => SparkAppRouteHost<global::Cadenza.CadenzaContext>.AssertSnapshotAsync(
            "Cadenza/Cadenza",
            Database,
            new Dictionary<string, string?>
            {
                ["Spark:Auth:PublicBaseUrl"] = "http://localhost",
                ["Spark:Mail:PickupFolder"] = Path.Combine(Path.GetTempPath(), "cadenza-route-tests-mail"),
            },
            "apps/Cadenza/Cadenza.Tests/RouteSnapshots/Cadenza.txt");
}

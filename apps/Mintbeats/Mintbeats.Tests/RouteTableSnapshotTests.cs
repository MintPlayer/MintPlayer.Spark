using Mintbeats.Tests._Infrastructure;
using MintPlayer.Spark.Tests.Shared;

namespace Mintbeats.Tests;

/// <summary>
/// Mintbeats's route table against <c>RouteSnapshots/Mintbeats.txt</c>: every endpoint with its methods and whether it is
/// reachable anonymously. A new public route is then a reviewed diff. Set <c>SPARK_UPDATE_ROUTE_SNAPSHOT=1</c> to accept
/// an intended change.
/// </summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class RouteTableSnapshotTests : SparkTestDriver
{
    [Fact]
    public Task Route_table_matches_the_committed_snapshot()
        => SparkAppRouteHost<global::Mintbeats.MintbeatsContext>.AssertSnapshotAsync(
            "Mintbeats/Mintbeats",
            Database,
            new Dictionary<string, string?>
            {
                ["Spark:Auth:PublicBaseUrl"] = "http://localhost",
                ["Spark:Mail:PickupFolder"] = Path.Combine(Path.GetTempPath(), "mintbeats-route-tests-mail"),
            },
            "apps/Mintbeats/Mintbeats.Tests/RouteSnapshots/Mintbeats.txt");
}

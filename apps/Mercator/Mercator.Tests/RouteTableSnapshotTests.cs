using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace Mercator.Tests;

/// <summary>
/// Mercator's route table against <c>RouteSnapshots/Mercator.txt</c>: every endpoint with its methods and whether it is
/// reachable anonymously. Drawings are private (D26), so no drawing route is; a new anonymous route is then a reviewed
/// diff. Set <c>SPARK_UPDATE_ROUTE_SNAPSHOT=1</c> to accept an intended change.
/// </summary>
public class RouteTableSnapshotTests : RavenSparkTestDriver
{
    [Fact]
    public Task Route_table_matches_the_committed_snapshot()
        => SparkAppRouteHost<global::Mercator.MercatorContext>.AssertSnapshotAsync(
            "Mercator/Mercator",
            Store.AsSparkTestDatabase(),
            new Dictionary<string, string?>
            {
                ["Spark:Auth:PublicBaseUrl"] = "http://localhost",
                ["Spark:Mail:PickupFolder"] = Path.Combine(Path.GetTempPath(), "mercator-route-tests-mail"),
                ["Spark:Auth:Providers:MicrosoftAccount:ClientId"] = "route-test",
                ["Spark:Auth:Providers:MicrosoftAccount:ClientSecret"] = "route-test",
                ["Spark:Auth:Providers:GitHub:ClientId"] = "route-test",
                ["Spark:Auth:Providers:GitHub:ClientSecret"] = "route-test",
                ["Spark:Auth:Providers:Google:ClientId"] = "route-test",
                ["Spark:Auth:Providers:Google:ClientSecret"] = "route-test",
            },
            "apps/Mercator/Mercator.Tests/RouteSnapshots/Mercator.txt");
}

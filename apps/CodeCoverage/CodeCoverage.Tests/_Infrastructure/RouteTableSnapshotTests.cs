using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;
using Xunit;

namespace CodeCoverage.Tests._Infrastructure;

/// <summary>
/// The production app's route table against a committed snapshot
/// (<c>docs/endpoints_generator_completion_plan.md</c> M0).
/// </summary>
/// <remarks>
/// Boots the real <c>Program</c> (not Development, so no Angular dev server) on whichever store
/// <c>SPARK_TEST_DATABASE</c> names (#756 M8j): the route table is the same on every one. It compares the endpoint data
/// source with <c>RouteSnapshots/CodeCoverage.txt</c>. <c>/health</c> and <c>/health/ready</c> are polled anonymously
/// by docker compose and the deploy workflow, and the MVC controllers carry <c>[SparkAuthorize]</c>; a refactor that
/// moves or re-guards any of them shows up here as a one-line diff. See <see cref="RouteTableSnapshot"/> for what a line
/// records; set <c>SPARK_UPDATE_ROUTE_SNAPSHOT=1</c> to accept an intended change.
/// </remarks>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class RouteTableSnapshotTests : SparkTestDriver
{
    [Fact]
    public Task Route_table_matches_the_committed_snapshot()
        => SparkAppRouteHost<CoverageSparkContext>.AssertSnapshotAsync(
            CoverageTest.Directory,
            Database,
            CoverageTest.Settings(Database, Path.Combine(Path.GetTempPath(), "coverage-route-tests-files")),
            "apps/CodeCoverage/CodeCoverage.Tests/RouteSnapshots/CodeCoverage.txt");
}

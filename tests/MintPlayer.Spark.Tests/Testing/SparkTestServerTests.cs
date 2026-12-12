using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>#777 D10: on CI a relational provider needs its server variable; locally it starts a server itself.</summary>
public class SparkTestServerTests
{
    private const string Variable = "SPARK_TEST_POSTGRESQL";

    private static string? Missing(params (string Name, string Value)[] set)
        => SparkTestServer.Missing(Variable, "PostgreSQL", "an embedded PostgreSQL server", name => set.FirstOrDefault(v => v.Name == name).Value);

    [Theory]
    [InlineData("CI")]
    [InlineData("TF_BUILD")]
    public void A_CI_run_without_the_variable_fails_naming_it_and_the_fix(string ci)
    {
        var message = Missing((ci, "true"));

        message.Should().NotBeNull();
        message.Should().Contain(Variable).And.Contain($"({ci} is set)").And.Contain("connection string").And.Contain("Locally");
    }

    [Fact]
    public void A_CI_run_with_the_variable_goes_on() => Missing(("CI", "true"), (Variable, "Host=localhost")).Should().BeNull();

    [Fact]
    public void A_local_run_without_the_variable_goes_on() => Missing().Should().BeNull();

    [Fact]
    public void CI_set_to_false_is_a_local_run() => Missing(("CI", "false")).Should().BeNull();
}

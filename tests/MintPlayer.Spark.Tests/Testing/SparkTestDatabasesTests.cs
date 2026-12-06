using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// #777 D6: a test assembly names its database in one line, <c>[assembly: SparkTestDatabase&lt;TProvider&gt;]</c>, and
/// references that provider's package. Nothing else picks: no build targets, no variable, never a default (#536 O16).
/// </summary>
public class SparkTestDatabasesTests
{
    private static readonly Type Raven = typeof(RavenSparkTestDatabaseProvider);

    [Fact]
    public void The_line_is_the_choice()
        => SparkTestDatabases.Select("T", Raven).Should().Be(Raven);

    [Fact]
    public void No_line_fails_naming_the_fix()
        => new Action(() => SparkTestDatabases.Select("T", line: null))
            .Should().Throw<InvalidOperationException>()
            .WithMessage("*T names no database*[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]*");

    [Fact]
    public void The_line_is_read_from_the_assembly()
        => SparkTestDatabases.Line(typeof(SparkTestDatabasesTests).Assembly).Should().Be(typeof(SparkCiTestDatabaseProvider));

    [Fact]
    public void An_assembly_without_the_line_has_none()
        => SparkTestDatabases.Line(typeof(SparkTestDatabases).Assembly).Should().BeNull();
}

/// <summary>
/// This repository's suites run on every store, one CI leg each (#777 D6): <see cref="SparkCiTestDatabaseProvider"/>
/// passes every call on to the provider <c>SPARK_TEST_DATABASE</c> names, and never falls back to a default (#536 O16).
/// </summary>
public class SparkCiTestDatabaseProviderTests
{
    [Theory]
    [InlineData("RavenDB", "RavenDB")]
    [InlineData("sqlserver", "SqlServer")]
    [InlineData("PostgreSql", "PostgreSql")]
    [InlineData(" inmemory ", "InMemory")]
    public void It_reports_the_provider_it_chose_not_its_own_name(string variable, string name)
        => SparkCiTestDatabaseProvider.Choose(variable, SparkCiTestDatabaseProvider.Load).Name.Should().Be(name);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void Without_the_variable_it_fails_rather_than_pick_a_default(string? variable)
        => new Action(() => SparkCiTestDatabaseProvider.Choose(variable, SparkCiTestDatabaseProvider.Load))
            .Should().Throw<InvalidOperationException>().WithMessage("*SPARK_TEST_DATABASE*InMemory, PostgreSql, RavenDB, SqlServer*");

    [Fact]
    public void An_unknown_name_fails_naming_the_four()
        => new Action(() => SparkCiTestDatabaseProvider.Choose("MariaDb", SparkCiTestDatabaseProvider.Load))
            .Should().Throw<InvalidOperationException>().WithMessage("*SPARK_TEST_DATABASE=MariaDb*InMemory, PostgreSql, RavenDB, SqlServer*");

    [Fact]
    public void A_provider_whose_package_is_not_referenced_fails_naming_the_package()
        => new Action(() => SparkCiTestDatabaseProvider.Choose("SqlServer", _ => null))
            .Should().Throw<InvalidOperationException>().WithMessage("*SPARK_TEST_DATABASE=SqlServer*MintPlayer.Spark.Testing.SqlServer*");
}

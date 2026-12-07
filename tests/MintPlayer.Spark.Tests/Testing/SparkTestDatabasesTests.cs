using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// #777 D6: a test assembly's database is the line <c>[assembly: SparkTestDatabase&lt;TProvider&gt;]</c>. The provider
/// testing package a project references adds it on build, so a downstream project writes none; a project writes it
/// itself only for InMemory or a provider of its own. No variable, never a default (#536 O16).
/// </summary>
public class SparkTestDatabasesTests
{
    private static readonly Type Raven = typeof(RavenSparkTestDatabaseProvider);

    [Fact]
    public void The_line_is_the_choice()
        => SparkTestDatabases.Select("T", Raven).Should().Be(Raven);

    [Fact]
    public void No_line_fails_naming_the_package_first_and_the_line_second()
        => new Action(() => SparkTestDatabases.Select("T", line: null))
            .Should().Throw<InvalidOperationException>()
            .WithMessage("*T names no database*Reference one provider testing package*MintPlayer.Spark.Testing.PostgreSql*"
                + "*ImplicitSparkTestDatabase*[assembly: SparkTestDatabase<InMemorySparkTestDatabaseProvider>]*");

    [Fact]
    public void The_line_is_read_from_the_assembly()
        => SparkTestDatabases.Line(typeof(SparkTestDatabasesTests).Assembly).Should().Be(typeof(SparkCiTestDatabaseProvider));

    [Fact]
    public void An_assembly_without_the_line_has_none()
        => SparkTestDatabases.Line(typeof(SparkTestDatabases).Assembly).Should().BeNull();
}

/// <summary>
/// This repository's suites run on every store, one CI leg each (#777 D6): <see cref="SparkCiTestDatabaseProvider"/>
/// passes every call on to the provider <c>SPARK_TEST_DATABASE</c> names. On CI it never falls back to a default (#536
/// O16); a local run without the variable takes RavenDB (owner, 2026-12-07, #776).
/// </summary>
public class SparkCiTestDatabaseProviderTests
{
    [Theory]
    [InlineData("RavenDB", "RavenDB")]
    [InlineData("sqlserver", "SqlServer")]
    [InlineData("PostgreSql", "PostgreSql")]
    [InlineData(" inmemory ", "InMemory")]
    public void It_reports_the_provider_it_chose_not_its_own_name(string variable, string name)
        => SparkCiTestDatabaseProvider.Choose(variable, onCi: true, SparkCiTestDatabaseProvider.Load).Name.Should().Be(name);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void Without_the_variable_a_CI_run_fails_rather_than_pick_a_default(string? variable)
        => new Action(() => SparkCiTestDatabaseProvider.Choose(variable, onCi: true, SparkCiTestDatabaseProvider.Load))
            .Should().Throw<InvalidOperationException>().WithMessage("*SPARK_TEST_DATABASE*InMemory, PostgreSql, RavenDB, SqlServer*");

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void Without_the_variable_a_local_run_takes_RavenDB(string? variable)
        => SparkCiTestDatabaseProvider.Choose(variable, onCi: false, SparkCiTestDatabaseProvider.Load).Name.Should().Be("RavenDB");

    [Fact]
    public void A_variable_beats_the_local_default()
        => SparkCiTestDatabaseProvider.Choose("InMemory", onCi: false, SparkCiTestDatabaseProvider.Load).Name.Should().Be("InMemory");

    [Fact]
    public void An_unknown_name_fails_naming_the_four()
        => new Action(() => SparkCiTestDatabaseProvider.Choose("MariaDb", onCi: false, SparkCiTestDatabaseProvider.Load))
            .Should().Throw<InvalidOperationException>().WithMessage("*SPARK_TEST_DATABASE=MariaDb*InMemory, PostgreSql, RavenDB, SqlServer*");

    [Fact]
    public void A_provider_whose_package_is_not_referenced_fails_naming_the_package()
        => new Action(() => SparkCiTestDatabaseProvider.Choose("SqlServer", onCi: false, _ => null))
            .Should().Throw<InvalidOperationException>().WithMessage("*SPARK_TEST_DATABASE=SqlServer*MintPlayer.Spark.Testing.SqlServer*");
}

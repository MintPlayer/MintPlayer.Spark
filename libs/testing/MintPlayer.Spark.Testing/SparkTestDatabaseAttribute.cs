namespace MintPlayer.Spark.Testing;

/// <summary>
/// The line that names a test assembly's database (#777 D6): <c>[assembly: SparkTestDatabase&lt;TProvider&gt;]</c>.
/// <see cref="SparkTestDatabases"/> reads it; without it, a test on a neutral driver fails, naming the fix.
/// </summary>
/// <remarks>
/// A provider testing package adds the line to the test project that references it, so the project writes none, and
/// switching databases is switching the package:
/// <list type="bullet">
/// <item><c>MintPlayer.Spark.Testing.RavenDB</c>: <c>RavenSparkTestDatabaseProvider</c>, an embedded server.</item>
/// <item><c>MintPlayer.Spark.Testing.SqlServer</c>: <c>SqlServerSparkTestDatabaseProvider</c>.</item>
/// <item><c>MintPlayer.Spark.Testing.PostgreSql</c>: <c>PostgreSqlSparkTestDatabaseProvider</c>.</item>
/// </list>
/// A project writes the line itself for <see cref="InMemorySparkTestDatabaseProvider"/> (no package of its own), or
/// for a provider of its own, such as one that picks among several stores for CI's legs. With a provider package it
/// then sets <c>&lt;ImplicitSparkTestDatabase&gt;false&lt;/ImplicitSparkTestDatabase&gt;</c>, or the build fails on two
/// lines (CS0579).
/// </remarks>
/// <typeparam name="TProvider">The database type, created once per test process.</typeparam>
[AttributeUsage(AttributeTargets.Assembly, AllowMultiple = false)]
public sealed class SparkTestDatabaseAttribute<TProvider> : Attribute
    where TProvider : ISparkTestDatabaseProvider, new()
{
    /// <summary>The provider type the line names.</summary>
    public Type ProviderType => typeof(TProvider);
}

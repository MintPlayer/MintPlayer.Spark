namespace MintPlayer.Spark.Testing;

/// <summary>
/// The one line that names a test assembly's database (#777 D6): <c>[assembly: SparkTestDatabase&lt;TProvider&gt;]</c>,
/// with the provider of the testing package the project references. To switch databases, change the line and the
/// package. <see cref="SparkTestDatabases"/> reads it; without it, a test on a neutral driver fails, naming the fix.
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item><c>RavenSparkTestDatabaseProvider</c>: <c>MintPlayer.Spark.Testing.RavenDB</c>, an embedded server.</item>
/// <item><c>SqlServerSparkTestDatabaseProvider</c>: <c>MintPlayer.Spark.Testing.SqlServer</c>.</item>
/// <item><c>PostgreSqlSparkTestDatabaseProvider</c>: <c>MintPlayer.Spark.Testing.PostgreSql</c>.</item>
/// <item><see cref="InMemorySparkTestDatabaseProvider"/>: this package, no server.</item>
/// </list>
/// A suite that runs on several stores, one CI leg each, names a provider of its own that picks among them.
/// </remarks>
/// <typeparam name="TProvider">The database type, created once per test process.</typeparam>
[AttributeUsage(AttributeTargets.Assembly, AllowMultiple = false)]
public sealed class SparkTestDatabaseAttribute<TProvider> : Attribute
    where TProvider : ISparkTestDatabaseProvider, new()
{
    /// <summary>The provider type the line names.</summary>
    public Type ProviderType => typeof(TProvider);
}

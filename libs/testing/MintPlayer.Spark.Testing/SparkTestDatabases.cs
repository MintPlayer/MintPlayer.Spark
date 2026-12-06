using System.Collections.Concurrent;
using System.Reflection;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// The database type a test assembly runs on (#777 D6): the one its <see cref="SparkTestDatabaseAttribute{TProvider}"/>
/// line names. Nothing else picks, and there is no default (#536 O16): without the line, a test on a neutral driver
/// fails and the message names the fix.
/// </summary>
public static class SparkTestDatabases
{
    private static readonly ConcurrentDictionary<Assembly, Lazy<ISparkTestDatabaseProvider>> Providers = new();

    /// <summary>The provider of <paramref name="testAssembly"/>, created once per process.</summary>
    /// <exception cref="InvalidOperationException">The assembly has no <c>[assembly: SparkTestDatabase&lt;…&gt;]</c> line.</exception>
    public static ISparkTestDatabaseProvider For(Assembly testAssembly)
    {
        ArgumentNullException.ThrowIfNull(testAssembly);
        return Providers.GetOrAdd(testAssembly, assembly => new Lazy<ISparkTestDatabaseProvider>(() =>
            (ISparkTestDatabaseProvider)Activator.CreateInstance(Select(assembly.GetName().Name, Line(assembly)))!)).Value;
    }

    /// <summary>The provider type <paramref name="assembly"/>'s line names, or <see langword="null"/> without one.</summary>
    internal static Type? Line(Assembly assembly)
        => assembly.GetCustomAttributes()
            .Select(attribute => attribute.GetType())
            .FirstOrDefault(type => type.IsGenericType && type.GetGenericTypeDefinition() == typeof(SparkTestDatabaseAttribute<>))
            ?.GetGenericArguments()[0];

    /// <summary>The rule, apart from the assembly.</summary>
    internal static Type Select(string? assemblyName, Type? line)
        => line ?? throw new InvalidOperationException(
            $"Test assembly {assemblyName} names no database. Add one line, for example "
            + "[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>], naming the provider of the testing package "
            + "the project references: RavenSparkTestDatabaseProvider (MintPlayer.Spark.Testing.RavenDB), "
            + "SqlServerSparkTestDatabaseProvider (.SqlServer), PostgreSqlSparkTestDatabaseProvider (.PostgreSql), or "
            + "InMemorySparkTestDatabaseProvider (no package).");
}

using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Shared;

/// <summary>
/// The database of a suite that runs on every store, one CI leg each (#777 D6): <c>MintPlayer.Spark.Tests</c> for the
/// framework, and the apps' test projects for #756's store-neutral proof. It passes every call on to the provider
/// <c>SPARK_TEST_DATABASE</c> names, and reports that provider's <see cref="Name"/>, not its own.
/// </summary>
/// <remarks>
/// <para>
/// A project links this file and names it in its own <c>SparkTestDatabase.cs</c>:
/// <c>[assembly: SparkTestDatabase&lt;SparkCiTestDatabaseProvider&gt;]</c>. It references the testing projects by
/// <c>ProjectReference</c>, which applies no package build files, so no package adds a line beside it. An application's
/// own test project gets its line from the testing package it references instead.
/// </para>
/// <para>
/// ⚠️ Never a default (#536 O16): without the variable it fails. A SQL Server leg that silently ran RavenDB would pass.
/// CI sets the variable per leg; set it yourself for a local run.
/// </para>
/// <para>
/// The providers are loaded by name, so a project references only the testing packages of the stores it runs on. A
/// variable naming one it does not reference fails, naming the package.
/// </para>
/// </remarks>
public sealed class SparkCiTestDatabaseProvider : ISparkTestDatabaseProvider
{
    public const string Variable = "SPARK_TEST_DATABASE";

    /// <summary>The stores, by the name the variable gives, with their provider type and package.</summary>
    private static readonly (string Name, string Type, string Package)[] Stores =
    [
        ("InMemory", "MintPlayer.Spark.Testing.InMemorySparkTestDatabaseProvider, MintPlayer.Spark.Testing", "MintPlayer.Spark.Testing"),
        ("PostgreSql", "MintPlayer.Spark.Testing.PostgreSqlSparkTestDatabaseProvider, MintPlayer.Spark.Testing.PostgreSql", "MintPlayer.Spark.Testing.PostgreSql"),
        ("RavenDB", "MintPlayer.Spark.Testing.RavenSparkTestDatabaseProvider, MintPlayer.Spark.Testing.RavenDB", "MintPlayer.Spark.Testing.RavenDB"),
        ("SqlServer", "MintPlayer.Spark.Testing.SqlServerSparkTestDatabaseProvider, MintPlayer.Spark.Testing.SqlServer", "MintPlayer.Spark.Testing.SqlServer"),
    ];

    private readonly Lazy<ISparkTestDatabaseProvider> chosen = new(() => Choose(Environment.GetEnvironmentVariable(Variable), Load));

    /// <summary>The chosen provider's name: messages and the provider checks read it.</summary>
    public string Name => chosen.Value.Name;

    public Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken = default)
        => chosen.Value.CreateDatabaseAsync(cancellationToken);

    /// <summary>The provider type, or <see langword="null"/> when its package is not in the test output.</summary>
    internal static Type? Load(string assemblyQualifiedName) => Type.GetType(assemblyQualifiedName, throwOnError: false);

    /// <summary>The rule, apart from the environment and the loader.</summary>
    internal static ISparkTestDatabaseProvider Choose(string? variable, Func<string, Type?> load)
    {
        var names = string.Join(", ", Stores.Select(s => s.Name));
        if (string.IsNullOrWhiteSpace(variable))
            throw new InvalidOperationException(
                $"Set {Variable} to the store this run tests: {names}. There is no default: a leg that silently ran another "
                + "store would pass.");

        var store = Stores.FirstOrDefault(s => string.Equals(s.Name, variable.Trim(), StringComparison.OrdinalIgnoreCase));
        if (store.Name is null)
            throw new InvalidOperationException($"{Variable}={variable} names no store. Choose one of: {names}.");

        var type = load(store.Type)
            ?? throw new InvalidOperationException(
                $"{Variable}={variable}, but this test project does not reference {store.Package}. Add it, or choose another store.");
        return (ISparkTestDatabaseProvider)Activator.CreateInstance(type)!;
    }
}

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Where a provider's test server comes from on CI (#777 D10). Locally, a provider that is given no server starts one
/// itself: PostgreSQL an embedded server, SQL Server LocalDB or a container. On CI that would hide a job that forgot to
/// start its server, and run the leg slower on a server nobody configured, so a CI run needs the variable.
/// </summary>
public static class SparkTestServer
{
    /// <summary>The variables a CI service sets: GitHub Actions' and most others' <c>CI</c>, Azure Pipelines' <c>TF_BUILD</c>.</summary>
    private static readonly string[] CiVariables = ["CI", "TF_BUILD"];

    /// <summary>
    /// Fails when this is a CI run and <paramref name="variable"/> names no server.
    /// </summary>
    /// <param name="variable">The variable that holds the connection string to a server, without a database.</param>
    /// <param name="store">The store's name, in the message.</param>
    /// <param name="localFallback">What the provider starts locally, in the message.</param>
    /// <exception cref="InvalidOperationException">A CI run without the variable.</exception>
    public static void RequireOnCi(string variable, string store, string localFallback)
    {
        if (Missing(variable, store, localFallback, Environment.GetEnvironmentVariable) is { } message)
            throw new InvalidOperationException(message);
    }

    /// <summary>The failure's message, or <see langword="null"/> when the run may go on.</summary>
    internal static string? Missing(string variable, string store, string localFallback, Func<string, string?> environment)
    {
        if (environment(variable) is { Length: > 0 })
            return null;
        if (CiVariables.FirstOrDefault(name => environment(name) is { Length: > 0 } value && !value.Equals("false", StringComparison.OrdinalIgnoreCase)) is not { } ci)
            return null;
        return $"{variable} is not set, and this is a CI run ({ci} is set). On CI the {store} tests run on a server the job "
            + $"starts: start one (a service container, or docker run) and set {variable} to its connection string, without "
            + $"a database. Locally, leave {variable} unset and the tests start {localFallback} themselves.";
    }
}

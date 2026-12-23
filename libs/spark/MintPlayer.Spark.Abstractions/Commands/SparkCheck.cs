using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Abstractions.Commands;

/// <summary>
/// One thing about an application that must be right before it serves a request (#912, D19). Startup refuses on a problem, and
/// <c>--spark-verify</c> reports it, from this one list. So a check that a library adds reaches the application's CI without a
/// change to a workflow.
/// </summary>
/// <param name="Name">What is checked, in a few words: <c>access rules</c>.</param>
/// <param name="Problems">
/// Every problem, each a sentence that says what to change. Empty when all is well. It gets a scope's services, and throws when the
/// configuration cannot be read at all.
/// </param>
/// <param name="NeedsDatabase">Whether it reads stored data. <c>--spark-verify</c> has no database, and names it as skipped.</param>
public sealed record SparkCheck(string Name, Func<IServiceProvider, IReadOnlyList<string>> Problems, bool NeedsDatabase = false);

/// <summary>Registers <see cref="SparkCheck"/>s.</summary>
public static class SparkCheckServiceCollectionExtensions
{
    /// <summary>Adds a check to startup and to <c>--spark-verify</c>. A later check of the same name takes its place.</summary>
    public static IServiceCollection AddSparkCheck(
        this IServiceCollection services, string name, Func<IServiceProvider, IReadOnlyList<string>> problems, bool needsDatabase = false)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentNullException.ThrowIfNull(problems);
        return services.AddSingleton(new SparkCheck(name, problems, needsDatabase));
    }
}

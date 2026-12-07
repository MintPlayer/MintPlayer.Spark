using CodeCoverage.Ingestion;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.Storage;

namespace CodeCoverage.Tests;

/// <summary>
/// The storage services the app's code takes, over the test's store (#777 M6), for a test that builds its container by
/// hand: the store, a session, Files' store and the run-data store, taken from the driver's container
/// (<see cref="MintPlayer.Spark.Testing.SparkTestDriverBase{TContext}.Services"/>). The run data is kept as RavenDB's
/// attachments on RavenDB and in Files' store elsewhere, as <c>Program</c> registers it (#756 D13).
/// </summary>
public static class CoverageSparkServices
{
    /// <summary>The store and a session per scope, with Files and the run data.</summary>
    public static IServiceCollection AddAppStore(this IServiceCollection services, IServiceProvider driver)
    {
        var store = driver.GetRequiredService<ISparkStore>();
        services.AddSingleton(store);
        services.AddScoped(_ => store.OpenSession());
        return services.AddFileStores(driver);
    }

    /// <summary>
    /// <paramref name="session"/> as every scope's session, with the store, Files and the run data, for a test that seeds,
    /// drives a service and reads back through one unit of work.
    /// </summary>
    public static IServiceCollection AddAppSession(this IServiceCollection services, ISparkSession session, IServiceProvider driver)
    {
        services.AddSingleton(driver.GetRequiredService<ISparkStore>());
        services.AddSingleton(session);
        return services.AddFileStores(driver);
    }

    /// <summary>The run-data store as <c>Program</c> registers it.</summary>
    public static IRunDataFiles RunData(this IServiceProvider driver) => new RunDataFiles(driver.GetDocumentFileStore());

    private static IServiceCollection AddFileStores(this IServiceCollection services, IServiceProvider driver)
    {
        services.AddSingleton(driver.GetRequiredService<IFileStore>());
        services.AddSingleton(driver.GetRequiredService<ISparkEntityFiles>());
        services.AddSingleton(driver.RunData());
        return services;
    }
}

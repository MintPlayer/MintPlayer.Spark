using CodeCoverage.Ingestion;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.Storage;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;

namespace CodeCoverage.Tests;

/// <summary>
/// The storage services the app's code takes since #756, over a test's RavenDB store, for a test that builds its
/// container by hand.
/// </summary>
/// <remarks>
/// The <see cref="ISparkSession"/> and the <see cref="IAsyncDocumentSession"/> of a scope are one unit of work: the
/// RavenDB session is the Spark session's own, so a test that seeds through either sees the other's changes, as
/// production code does. Files keep their bytes as RavenDB attachments, which is what an app on RavenDB gets without a
/// <c>Files</c> section, and the run data is always kept there on RavenDB (<see cref="IRunDataFiles"/>).
/// </remarks>
public static class CoverageSparkServices
{
    public static IServiceCollection AddCoverageStorage(this IServiceCollection services, IDocumentStore store)
    {
        var files = new RavenAttachmentFileStore(store);
        services.AddSingleton(store);
        services.AddSingleton(store.AsSparkStore());
        services.AddScoped(sp => sp.GetRequiredService<ISparkStore>().OpenSession());
        services.AddScoped(sp => sp.GetRequiredService<ISparkSession>().AsRavenSession());
        services.AddSingleton<IFileStore>(files);
        services.AddSingleton(files.EntityFiles());
        services.AddSingleton<IRunDataFiles>(new RunDataFiles(files));
        return services;
    }

    /// <summary>
    /// <paramref name="session"/> and its <see cref="ISparkSession"/> over the same unit of work, with the store and Files
    /// behind it, for a test that hands every service one session.
    /// </summary>
    public static IServiceCollection AddCoverageSession(this IServiceCollection services, IAsyncDocumentSession session)
    {
        var store = session.Advanced.DocumentStore;
        var files = new RavenAttachmentFileStore(store);
        services.AddSingleton(session);
        services.AddSingleton(session.AsSparkSession());
        services.AddSingleton(store);
        services.AddSingleton(store.AsSparkStore());
        services.AddSingleton<IFileStore>(files);
        services.AddSingleton(files.EntityFiles());
        services.AddSingleton<IRunDataFiles>(new RunDataFiles(files));
        return services;
    }

    /// <summary>Files' store over <paramref name="store"/>, as <see cref="AddCoverageStorage"/> registers it.</summary>
    public static IFileStore Files(this IDocumentStore store) => new RavenAttachmentFileStore(store);

    /// <summary>The app's run-data store over <paramref name="store"/>, as <see cref="AddCoverageStorage"/> registers it.</summary>
    public static IRunDataFiles RunData(this IDocumentStore store) => new RunDataFiles(store.Files());
}

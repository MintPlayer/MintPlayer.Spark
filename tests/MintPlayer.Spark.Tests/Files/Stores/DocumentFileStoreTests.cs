using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.FileSystem;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Storage.InMemory;
using MintPlayer.Spark.Storage.Raven;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Files.Stores;

/// <summary>
/// The store for data an app keeps with its documents (#756 D13): on RavenDB its attachments, whatever store Files keeps
/// the uploads in, so CodeCoverage's run data stays on its documents while production keeps uploads in S3.
/// </summary>
public class DocumentFileStoreTests : RavenSparkTestDriver
{
    [Fact]
    public void On_RavenDB_it_is_the_attachments_even_when_Files_keeps_uploads_elsewhere()
    {
        using var services = Container(new RavenSparkStore(Store));

        services.GetDocumentFileStore().Should().BeOfType<RavenAttachmentFileStore>();
    }

    [Fact]
    public void On_another_store_it_is_the_store_Files_keeps_uploads_in()
    {
        using var services = Container(new InMemorySparkStore(new InMemoryDatabase()));

        services.GetDocumentFileStore().Should().BeSameAs(services.GetRequiredService<IFileStore>());
    }

    private static ServiceProvider Container(ISparkStore store)
        => new ServiceCollection()
            .AddSingleton(store)
            .AddSingleton<IFileStore>(new FileSystemFileStore(new FileSystemFileStoreOptions
            {
                RootPath = Path.Combine(Path.GetTempPath(), "spark-document-files-" + Guid.NewGuid().ToString("N")),
            }))
            .BuildServiceProvider();
}

using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Files.FileSystem;
using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Storage.InMemory;
using MintPlayer.Spark.Storage.Raven;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Files.Stores;

/// <summary>
/// #756 A4 (PRD D13): server code writes an entity's own objects within the save that stores the entity. CodeCoverage
/// writes its reports in the save that creates the build, Mercator its records with the drawing's cells. On RavenDB the
/// object joins the save's batch; on any other store it is written before the commit.
/// </summary>
public class SparkEntityFilesTests : RavenSparkTestDriver
{
    private const string ReportId = "s-abc-0-coverage.xml";

    [Fact]
    public async Task On_RavenDB_the_object_is_written_in_the_save_that_creates_its_entity()
    {
        var store = new RavenSparkStore(Store);
        var fileStore = new RavenAttachmentFileStore(Store);
        var files = new SparkEntityFiles(fileStore);

        using (var session = store.OpenSession())
        {
            await session.StoreAsync(new Build { Name = "first" }, "builds/1-A");
            await files.StoreAsync(session, "builds/1-A", ReportId, new MemoryStream([1, 2, 3]), "application/xml", CancellationToken.None);
            (await ReadAsync(fileStore, "builds/1-A", ReportId)).Should().BeNull("nothing is written before the commit");
            await session.SaveChangesAsync();
        }

        (await ReadAsync(fileStore, "builds/1-A", ReportId)).Should().Equal(new byte[] { 1, 2, 3 });
    }

    [Fact]
    public async Task On_RavenDB_a_commit_that_fails_leaves_no_object()
    {
        var store = new RavenSparkStore(Store);
        var fileStore = new RavenAttachmentFileStore(Store);
        var files = new SparkEntityFiles(fileStore);
        using (var first = store.OpenSession())
        {
            await first.StoreAsync(new Build { Name = "already there" }, "builds/2-A");
            await first.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
        {
            // Committed only when nothing is stored there yet, so the commit fails.
            await session.StoreAsync(new Build { Name = "second" }, expectedVersion: string.Empty, "builds/2-A");
            await files.StoreAsync(session, "builds/2-A", ReportId, new MemoryStream([4, 5, 6]), null, CancellationToken.None);
            await ((Func<Task>)(() => session.SaveChangesAsync())).Should().ThrowAsync<Exception>();
        }

        (await ReadAsync(fileStore, "builds/2-A", ReportId)).Should().BeNull("the object was part of the commit that failed");
    }

    [Fact]
    public async Task On_RavenDB_a_copy_joins_the_save_that_creates_its_entity()
    {
        var store = new RavenSparkStore(Store);
        var fileStore = new RavenAttachmentFileStore(Store);
        var files = new SparkEntityFiles(fileStore);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new Build { Name = "source" }, "builds/3-A");
            await files.StoreAsync(seed, "builds/3-A", ReportId, new MemoryStream([7, 8, 9]), null, CancellationToken.None);
            await seed.SaveChangesAsync();
        }

        using (var session = store.OpenSession())
        {
            await session.StoreAsync(new Build { Name = "snapshot" }, "builds/4-A");
            await files.CopyAsync(session, "builds/3-A", ReportId, "builds/4-A", "copied.xml", CancellationToken.None);
            (await ReadAsync(fileStore, "builds/4-A", "copied.xml")).Should().BeNull("nothing is written before the commit");
            await session.SaveChangesAsync();
        }

        (await ReadAsync(fileStore, "builds/4-A", "copied.xml")).Should().Equal(new byte[] { 7, 8, 9 });
        (await ReadAsync(fileStore, "builds/3-A", ReportId)).Should().Equal(new byte[] { 7, 8, 9 }, "a copy leaves its source");
    }

    [Fact]
    public async Task On_a_store_outside_the_save_the_object_lands_with_the_commit()
    {
        // #756 M7: the bytes wait under a pending key and move after the commit, so a lost save changes no object.
        var root = Path.Combine(Path.GetTempPath(), "spark-entity-files-" + Guid.NewGuid().ToString("N"));
        try
        {
            var fileStore = new FileSystemFileStore(new FileSystemFileStoreOptions { RootPath = root });
            var files = new SparkEntityFiles(fileStore);
            ISparkStore store = new InMemorySparkStore(new InMemoryDatabase());

            using (var session = store.OpenSession())
            {
                await session.StoreAsync(new Build { Name = "first" }, "builds/1-A");
                await files.StoreAsync(session, "builds/1-A", ReportId, new MemoryStream([1, 2, 3]), null, CancellationToken.None);
                (await ReadAsync(fileStore, "builds/1-A", ReportId)).Should().BeNull("the object lands only with the commit");
                await session.SaveChangesAsync();
            }
            (await ReadAsync(fileStore, "builds/1-A", ReportId)).Should().Equal(new byte[] { 1, 2, 3 });

            // A copy reads the committed source, and lands with its own save.
            using (var session = store.OpenSession())
            {
                await files.CopyAsync(session, "builds/1-A", ReportId, "builds/1-A", "copied.xml", CancellationToken.None);
                (await ReadAsync(fileStore, "builds/1-A", "copied.xml")).Should().BeNull();
                await session.SaveChangesAsync();
            }

            (await ReadAsync(fileStore, "builds/1-A", "copied.xml")).Should().Equal(new byte[] { 1, 2, 3 });
        }
        finally
        {
            if (Directory.Exists(root))
                Directory.Delete(root, recursive: true);
        }
    }

    private static async Task<byte[]?> ReadAsync(IFileStore fileStore, string entityId, string fileId)
    {
        await using var stream = await fileStore.OpenReadAsync(fileStore.EntityKey(entityId, fileId), CancellationToken.None);
        if (stream is null)
            return null;
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        return buffer.ToArray();
    }

    private sealed class Build
    {
        public string? Id { get; set; }
        public string? Name { get; set; }
    }
}

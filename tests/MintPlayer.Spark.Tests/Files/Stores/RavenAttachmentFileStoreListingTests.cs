using MintPlayer.Spark.Files.Storage;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;

namespace MintPlayer.Spark.Tests.Files.Stores;

/// <summary>
/// The RavenDB store's listing (<see cref="RavenAttachmentFileStore.ListAsync"/>): the attachments of one document, each
/// with its size. The conformance suite covers the object stores; this is its listing case for attachments (#756 A4).
/// </summary>
public class RavenAttachmentFileStoreListingTests : RavenSparkTestDriver
{
    [Fact]
    public async Task A_listing_reports_each_attachment_and_its_length()
    {
        using (var session = Store.OpenAsyncSession())
        {
            await session.StoreAsync(new Drawing(), "drawings/1-A");
            await session.StoreAsync(new Drawing(), "drawings/12-A");
            await session.SaveChangesAsync();
        }
        var store = new RavenAttachmentFileStore(Store);
        await store.WriteAsync(store.EntityKey("drawings/1-A", "part-0"), new MemoryStream(new byte[3]), null, CancellationToken.None);
        await store.WriteAsync(store.EntityKey("drawings/1-A", "part-1"), new MemoryStream(new byte[70_000]), null, CancellationToken.None);
        await store.WriteAsync(store.EntityKey("drawings/12-A", "part-0"), new MemoryStream(new byte[5]), null, CancellationToken.None);

        var listed = new Dictionary<string, long>();
        await foreach (var item in store.ListAsync(store.EntityPrefix("drawings/1-A"), CancellationToken.None))
            listed[item.Key] = item.Length;

        listed.Should().HaveCount(2, "a document's prefix lists that document's attachments only");
        listed["drawings/1-A/part-0"].Should().Be(3);
        listed["drawings/1-A/part-1"].Should().Be(70_000);
    }

    private sealed class Drawing
    {
        public string? Name { get; set; }
    }
}

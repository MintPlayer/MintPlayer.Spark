using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Storage.Raven;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents.Operations.Indexes;

namespace MintPlayer.Spark.Tests.Storage;

/// <summary>
/// #756 M2: <see cref="ISparkSession.Query{T}(TimeSpan)"/> on RavenDB, when the index is still stale after the wait. An
/// app fails closed on it (QnA withholds Delete), so it must be able to catch it without naming RavenDB: a
/// <see cref="TimeoutException"/>, whichever way the query executes.
/// </summary>
public class RavenQueryWaitTests : RavenSparkTestDriver
{
    [Fact]
    public async Task A_query_still_stale_after_its_wait_throws_a_TimeoutException()
    {
        var store = new RavenSparkStore(Store);
        using (var seed = store.OpenSession())
        {
            await seed.StoreAsync(new Note { Text = "first" }, "notes/1");
            await seed.SaveChangesAsync();
        }
        // The query's auto index exists and has caught up; then indexing stops, so the next write leaves it stale.
        using (var warm = store.OpenSession())
            (await warm.CountAsync(warm.Query<Note>(TimeSpan.FromSeconds(30)).Where(n => n.Text == "first"))).Should().Be(1);
        await Store.Maintenance.SendAsync(new StopIndexingOperation());
        using (var write = store.OpenSession())
        {
            await write.StoreAsync(new Note { Text = "second" }, "notes/2");
            await write.SaveChangesAsync();
        }

        using var session = store.OpenSession();
        var wait = TimeSpan.FromMilliseconds(200);
        await ((Func<Task>)(() => session.AnyAsync(session.Query<Note>(wait).Where(n => n.Text == "second")))).Should().ThrowAsync<TimeoutException>();
        await ((Func<Task>)(() => session.ToListAsync(session.Query<Note>(wait).Where(n => n.Text == "second")))).Should().ThrowAsync<TimeoutException>();
    }

    private sealed class Note
    {
        public string? Id { get; set; }
        public string? Text { get; set; }
    }
}

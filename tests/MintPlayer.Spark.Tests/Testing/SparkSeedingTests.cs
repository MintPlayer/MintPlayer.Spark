using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Storage.InMemory;
using MintPlayer.Spark.Testing;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// <see cref="SparkSeeding.SeedAsync"/> waits on every collection the seed wrote (#777 S5). The store is substituted
/// around an in-memory one, so the test reads which collections the seed waits on: the in-memory store is current at
/// commit and would return at once either way.
/// </summary>
public class SparkSeedingTests
{
    public sealed class SsNote
    {
        public string? Id { get; set; }
        public string Text { get; set; } = string.Empty;
    }

    [Fact]
    public async Task A_seed_that_saves_inside_its_lambda_is_waited_on_too()
    {
        var inner = new InMemorySparkStore(new InMemoryDatabase());
        var store = Substitute.For<ISparkStore>();
        store.OpenSession().Returns(_ => inner.OpenSession());
        string[]? waited = null;
        store.WaitForConsistencyAsync(
                Arg.Any<ISparkSession?>(),
                Arg.Do<IReadOnlyCollection<string>>(collections => waited = [.. collections]),
                Arg.Any<TimeSpan>(),
                Arg.Any<Action<Exception, string, TimeSpan>?>(),
                Arg.Any<CancellationToken>())
            .Returns(Task.FromResult(true));
        using var services = new ServiceCollection().AddSingleton(store).BuildServiceProvider();

        // The seed's own save writes the note; the seed's final save then has nothing left to write.
        await SparkSeeding.SeedAsync(services, async session =>
        {
            await session.StoreAsync(new SsNote { Text = "saved inside the seed" }, "ssnotes/1");
            await session.SaveChangesAsync();
        });

        using var probe = inner.OpenSession();
        waited.Should().NotBeNull("the seed wrote a note, so it waits until every query sees it");
        waited!.Should().Contain(probe.GetCollectionName(typeof(SsNote)));
    }
}

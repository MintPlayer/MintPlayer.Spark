using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Replication;
using MintPlayer.Spark.Replication.Registry;
using MintPlayer.Spark.Testing;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Replication;

/// <summary>
/// The registry on each store type (#766 D11, spike R8): two modules, each with a registry of its own built on the run's
/// database through the ordinary provider call, see each other, keep a pinned thumbprint and update a pair without losing
/// a concurrent change.
/// </summary>
public class ReplicationRegistryStoreTests : SparkTestDriver
{
    private ServiceProvider Module(string name)
    {
        var environment = Substitute.For<IHostEnvironment>();
        environment.EnvironmentName.Returns(Environments.Production);
        return new ServiceCollection()
            .AddLogging()
            .AddSingleton(environment)
            .Configure<SparkReplicationOptions>(o =>
            {
                o.ModuleName = name;
                o.ModuleUrl = $"http://{name.ToLowerInvariant()}.test";
                o.UseRegistry(registry =>
                {
                    Database.UseProvider(registry);
                    Database.ConfigureServices(registry.Services);
                });
            })
            .AddSingleton<RegistryStore>()
            .AddSingleton<ReplicationRegistry>()
            .BuildServiceProvider();
    }

    private static RegisteredModule Registration(string name, string? thumbprint) => new()
    {
        Name = name,
        Url = $"http://{name.ToLowerInvariant()}.test",
        StoreProvider = "Test",
        CertificateThumbprint = thumbprint,
        Feeds = [new RegisteredFeed { SourceModule = "Owner", Collection = "Contacts", Members = [new("Email", "Email")] }],
    };

    [Fact]
    public async Task Two_modules_share_the_registry_and_its_pins()
    {
        await using var owner = Module("Owner");
        await using var consumer = Module("Consumer");
        var ownerRegistry = owner.GetRequiredService<ReplicationRegistry>();
        var consumerRegistry = consumer.GetRequiredService<ReplicationRegistry>();

        await ownerRegistry.RegisterAsync(Registration("Owner", "AA"));
        await consumerRegistry.RegisterAsync(Registration("Consumer", "BB"));

        (await ownerRegistry.ListAsync()).Select(m => m.Name).Order().Should().Equal("Consumer", "Owner");
        var seen = await ownerRegistry.FindAsync("consumer");
        seen.Should().NotBeNull("the owner reads the consumer's registration from its own connection");
        seen!.CertificateThumbprint.Should().Be("BB");
        seen.Feeds.Single().Members.Single().Source.Should().Be("Email");

        var impostor = () => ownerRegistry.RegisterAsync(Registration("Consumer", "CC"));
        await impostor.Should().ThrowAsync<InvalidOperationException>("a module's first thumbprint is pinned (R2-H7)");
        (await consumerRegistry.FindAsync("Consumer"))!.CertificateThumbprint.Should().Be("BB");
    }

    [Fact]
    public async Task Concurrent_updates_of_a_pair_all_land()
    {
        await using var first = Module("Owner");
        await using var second = Module("Owner");
        var registries = new[] { first.GetRequiredService<ReplicationRegistry>(), second.GetRequiredService<ReplicationRegistry>() };

        // Two owner instances recording errors on one pair at once: compare-and-swap retries, nothing is lost.
        await Task.WhenAll(Enumerable.Range(0, 10).Select(i => registries[i % 2].UpdatePairAsync("Owner", "Consumer",
            state => (state ?? new PairState { Owner = "Owner", Consumer = "Consumer" }) with { Errors = [.. state?.Errors ?? [], $"e{i}"] })));

        var pair = await registries[0].GetPairAsync("Owner", "Consumer");
        pair!.Errors.Order().Should().Equal(Enumerable.Range(0, 10).Select(i => $"e{i}").Order());
    }
}

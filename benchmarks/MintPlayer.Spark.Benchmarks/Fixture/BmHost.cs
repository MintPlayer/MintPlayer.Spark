using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Benchmarks.Fixture;

/// <summary>
/// An in-process Spark host on the in-memory database (<see cref="SparkEndpointFactory{TContext}"/>, as the endpoint
/// tests boot it), with the <see cref="BmModel"/> types and a client. In-memory, so a timing measures Spark rather than a
/// database server.
/// </summary>
public sealed class BmHost : IAsyncDisposable
{
    private BmHost(SparkEndpointFactory<BmContext> factory)
    {
        Factory = factory;
        Client = new SparkClient(factory.CreateClient(), ownsClient: true);
    }

    public SparkEndpointFactory<BmContext> Factory { get; }

    public SparkClient Client { get; }

    /// <summary>The JSON options the host's requests and responses use, as Spark configures them.</summary>
    public System.Text.Json.JsonSerializerOptions JsonOptions
        => Factory.GetService<Microsoft.Extensions.Options.IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>().Value.SerializerOptions;

    /// <summary>Boots the host. Nothing is seeded yet.</summary>
    public static BmHost Start()
        => new(new SparkEndpointFactory<BmContext>(
            new InMemorySparkTestDatabase(),
            BmModel.All(),
            configureServices: services =>
            {
                services.AddScoped<BmOrderActions>();
                services.AddScoped<BmCustomerActions>();
                services.AddScoped<BmLineActions>();
                services.AddScoped<BmAddressActions>();
                services.AddScoped<BmCoordinatesActions>();
            }));

    public Task SeedAsync(int orders)
        => Factory.SeedAsync(async session =>
        {
            for (var i = 1; i <= BmData.Customers; i++)
                await session.StoreAsync(BmData.Customer(i), BmData.CustomerId(i));
            for (var i = 1; i <= orders; i++)
                await session.StoreAsync(BmData.Order(i), BmData.OrderId(i));
        });

    public static async Task<BmHost> StartSeededAsync(int orders)
    {
        var host = Start();
        await host.SeedAsync(orders);
        return host;
    }

    public async ValueTask DisposeAsync()
    {
        Client.Dispose();
        await Factory.DisposeAsync();
    }
}

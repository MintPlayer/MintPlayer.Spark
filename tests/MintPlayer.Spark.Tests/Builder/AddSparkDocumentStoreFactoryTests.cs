using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Configuration;
using MintPlayer.Spark.Storage.Raven;
using MintPlayer.Spark.Testing;
using NSubstitute;
using Raven.Client.Documents;
using Raven.Client.Documents.Conventions;
using Raven.Client.ServerWide.Operations;

namespace MintPlayer.Spark.Tests.Builder;

/// <summary>
/// The IDocumentStore singleton factory inside <c>UseRavenDb()</c> is normally bypassed by tests
/// that pre-register an embedded Raven instance via <see cref="MintPlayer.Spark.Testing.SparkEndpointFactory{TContext}"/>.
/// This fixture instead lets the factory build its own DocumentStore against the embedded
/// server's HTTP URL — pinning the GUID id-generator wiring, the JSON converters, the
/// "EnsureDatabaseCreated" branch of <see cref="ISparkStoreConnection"/>, and that creating the store never connects.
/// </summary>
public class AddSparkDocumentStoreFactoryTests(RavenSparkSharedDatabase database)
    : RavenSparkSharedTestDriver(database), IClassFixture<RavenSparkSharedDatabase>
{
    private static IConfiguration BuildConfiguration(string url, string database, bool ensureCreated, int retries = 0)
    {
        return new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Spark:RavenDb:Urls:0"] = url,
                ["Spark:RavenDb:Database"] = database,
                ["Spark:RavenDb:EnsureDatabaseCreated"] = ensureCreated ? "true" : "false",
                ["Spark:RavenDb:MaxConnectionRetries"] = retries.ToString(),
            })
            .Build();
    }

    private static IServiceProvider BuildProvider(IConfiguration configuration, bool development)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        var env = Substitute.For<IHostEnvironment>();
        env.EnvironmentName.Returns(development ? Environments.Development : Environments.Production);
        services.AddSingleton(env);
        services.AddSpark(configuration, spark => spark.UseRavenDb());
        return services.BuildServiceProvider();
    }

    [Fact]
    public void Factory_returns_DocumentStore_with_configured_url_and_database()
    {
        var dbName = "test-factory-" + Guid.NewGuid().ToString("N");
        var configuration = BuildConfiguration(Store.Urls[0], dbName, ensureCreated: false);

        using var sp = (ServiceProvider)BuildProvider(configuration, development: false);
        var store = sp.GetRequiredService<IDocumentStore>();

        store.Urls.Should().BeEquivalentTo(new[] { Store.Urls[0] });
        store.Database.Should().Be(dbName);
        // store.Initialize() was called inside the factory — non-initialized stores throw on most ops.
        var act = () => store.Conventions.GetCollectionName(typeof(string));
        act.Should().NotThrow();
    }

    [Fact]
    public async Task Factory_wires_a_GUID_based_async_document_id_generator()
    {
        var dbName = "test-factory-" + Guid.NewGuid().ToString("N");
        var configuration = BuildConfiguration(Store.Urls[0], dbName, ensureCreated: false);

        using var sp = (ServiceProvider)BuildProvider(configuration, development: false);
        var store = sp.GetRequiredService<IDocumentStore>();

        var entity = new FactoryProbe();
        var id = await store.Conventions.AsyncDocumentIdGenerator(store.Database, entity);

        // The generator format is "{collection}/{guid}", lower case (#536 D7): "factoryprobes/…".
        id.Should().Contain("/");
        id.Should().StartWith(store.Conventions.GetCollectionName(typeof(FactoryProbe)).ToLowerInvariant() + "/");
        Guid.TryParse(id.Split('/').Last(), out _).Should().BeTrue();
    }

    [Fact]
    public async Task Connecting_creates_a_missing_database_when_EnsureDatabaseCreated_is_true_in_production()
    {
        var dbName = "test-create-" + Guid.NewGuid().ToString("N");
        var configuration = BuildConfiguration(Store.Urls[0], dbName, ensureCreated: true);

        using var sp = (ServiceProvider)BuildProvider(configuration, development: false);
        var store = sp.GetRequiredService<IDocumentStore>();

        (await NamesAsync(store)).Should().NotContain(dbName, "creating the store does not connect");
        await sp.GetRequiredService<ISparkStoreConnection>().ConnectAsync();
        (await NamesAsync(store)).Should().Contain(dbName);
    }

    [Fact]
    public async Task Connecting_skips_the_create_database_check_when_EnsureDatabaseCreated_is_false_and_environment_is_production()
    {
        // Pin the early-skip branch — production hosts that don't opt in must not auto-create
        // databases. We use a name we never create; if the factory had created it, this would
        // be findable on the server.
        var dbName = "test-skip-" + Guid.NewGuid().ToString("N");
        var configuration = BuildConfiguration(Store.Urls[0], dbName, ensureCreated: false);

        using var sp = (ServiceProvider)BuildProvider(configuration, development: false);
        var store = sp.GetRequiredService<IDocumentStore>();

        await sp.GetRequiredService<ISparkStoreConnection>().ConnectAsync();
        (await NamesAsync(store)).Should().NotContain(dbName);
    }

    [Fact]
    public async Task Creating_a_database_that_another_instance_just_created_is_no_error()
    {
        var dbName = "test-race-" + Guid.NewGuid().ToString("N");
        using var sp = (ServiceProvider)BuildProvider(BuildConfiguration(Store.Urls[0], dbName, ensureCreated: true), development: false);
        var store = sp.GetRequiredService<IDocumentStore>();

        await RavenStoreConnection.CreateDatabaseAsync(store);
        var act = () => RavenStoreConnection.CreateDatabaseAsync(store);

        await act.Should().NotThrowAsync();
        (await NamesAsync(store)).Should().Contain(dbName);
    }

    /// <summary>What --spark-verify relies on (#912, D19): it creates services that inject a session, on a machine without a server.</summary>
    [Fact]
    public void Creating_the_store_and_a_session_needs_no_server()
    {
        // Port 9 refuses. With a connection attempt this would take 30 retries of two seconds, and then throw.
        var configuration = BuildConfiguration("http://localhost:9", "nowhere", ensureCreated: true, retries: 30);
        using var sp = (ServiceProvider)BuildProvider(configuration, development: true);
        using var scope = sp.CreateScope();

        var watch = System.Diagnostics.Stopwatch.StartNew();
        scope.ServiceProvider.GetRequiredService<ISparkSession>().Should().NotBeNull();
        watch.Elapsed.Should().BeLessThan(TimeSpan.FromSeconds(30));
    }

    private static Task<string[]> NamesAsync(IDocumentStore store)
        => store.Maintenance.Server.SendAsync(new GetDatabaseNamesOperation(0, int.MaxValue));

    private sealed class FactoryProbe
    {
        public string? Id { get; set; }
    }
}

using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// #756 A7: one JSON fixture file, in RavenDB's query-result format, seeds the database <c>SPARK_TEST_DATABASE</c> picks.
/// A RavenDB-only test's fixtures then serve an app's tests on every store.
/// </summary>
/// <remarks>Fixture names start with <c>Jf</c>: <c>ActionsResolver</c> matches actions classes by simple name.</remarks>
public class SparkJsonFixturesTests : SparkTestDriver
{
    private static readonly Guid ShipmentTypeId = Guid.Parse("7560a700-0000-4000-8000-000000000001");

    private SparkEndpointFactory? factory;
    private readonly List<string> files = [];

    public override async Task DisposeAsync()
    {
        if (factory is not null)
            await factory.DisposeAsync();
        foreach (var file in files)
            File.Delete(file);
        await base.DisposeAsync();
    }

    private SparkEndpointFactory Start() => factory = new SparkEndpointFactory(Database, [ShipmentModel()], security: SparkTestSecurity.Permissive);

    private string Fixture(string json)
    {
        var path = Path.Combine(Path.GetTempPath(), $"spark-json-fixture-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, json);
        files.Add(path);
        return path;
    }

    [Fact]
    public async Task A_fixture_file_seeds_typed_documents_that_load_and_query()
    {
        var host = Start();
        var path = Fixture("""
            {
              "Results": [
                {
                  "Name": "Antwerp",
                  "Status": "Shipped",
                  "Departs": "2027-03-01T09:00:00.0000000-05:00",
                  "Weight": 1200,
                  "Legacy": "a field the type does not declare",
                  "@metadata": { "@id": "jfshipments/1", "@collection": "JfShipments", "@change-vector": "A:1-x", "@last-modified": "2026-12-05T10:00:00.0000000Z" }
                },
                {
                  "Name": "Ghent",
                  "Status": "Pending",
                  "Departs": "2027-03-02T09:00:00.0000000+01:00",
                  "Weight": 800,
                  "@metadata": { "@id": "jfshipments/2", "@collection": "JfShipments" }
                }
              ]
            }
            """);

        await host.SeedFromJsonAsync(path);

        var store = host.GetService<ISparkStore>();
        using var session = store.OpenSession();
        var antwerp = await session.LoadAsync<JfShipment>("jfshipments/1");
        antwerp.Should().NotBeNull();
        antwerp!.Name.Should().Be("Antwerp");
        antwerp.Status.Should().Be(JfShipmentStatus.Shipped);
        antwerp.Weight.Should().Be(1200);
        antwerp.Departs.UtcDateTime.Should().Be(new DateTime(2027, 3, 1, 14, 0, 0, DateTimeKind.Utc), "the value is read with the offset it is written with");
        if (store.ProviderName == SparkStoreProviders.PostgreSql)
            antwerp.Departs.Offset.Should().Be(TimeSpan.Zero, "timestamptz keeps the instant, read back at offset 0 (relational D5)");
        else
            antwerp.Departs.Offset.Should().Be(TimeSpan.FromHours(-5), "the store keeps the offset as written");

        var shipped = await session.ToListAsync(session.Query<JfShipment>().Where(s => s.Status == JfShipmentStatus.Shipped));
        shipped.Select(s => s.Id).Should().BeEquivalentTo(["jfshipments/1"]);
    }

    [Fact]
    public async Task A_collection_no_stored_type_has_is_an_error_and_nothing_is_stored()
    {
        var host = Start();
        var path = Fixture("""
            {
              "Results": [
                { "Name": "Kept back", "@metadata": { "@id": "jfshipments/3", "@collection": "JfShipments" } },
                { "Name": "Nowhere", "@metadata": { "@id": "jfparcels/1", "@collection": "JfParcels" } }
              ]
            }
            """);

        await host.Invoking(h => h.SeedFromJsonAsync(path)).Should().ThrowAsync<InvalidOperationException>();

        using var session = host.GetService<ISparkStore>().OpenSession();
        (await session.LoadAsync<JfShipment>("jfshipments/3")).Should().BeNull("the fixtures are stored in one save");
    }

    private static EntityTypeFile ShipmentModel() => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = ShipmentTypeId,
            Name = "JfShipment",
            ClrType = typeof(JfShipment).FullName!,
            Breadcrumb = "{Name}",
            Attributes =
            [
                new() { Id = Guid.Parse("7560a700-0000-4000-8000-0000000000a1"), Name = "Name", DataType = "string" },
                new() { Id = Guid.Parse("7560a700-0000-4000-8000-0000000000a2"), Name = "Weight", DataType = "number" },
            ],
        },
    };
}

public enum JfShipmentStatus { Pending, Shipped }

public class JfShipment
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public JfShipmentStatus Status { get; set; }
    public DateTimeOffset Departs { get; set; }
    public int Weight { get; set; }
}

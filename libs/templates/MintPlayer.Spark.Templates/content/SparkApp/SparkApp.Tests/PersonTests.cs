using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Testing;

namespace SparkApp.Tests;

/// <summary>
/// A sample test. It runs on <c>SparkTestDriver&lt;SparkAppContext&gt;</c>, so it holds no store code: each test gets its
/// own database on the store whose testing package this project references, readied with the app's context and the
/// model below. Seed through <c>SeedAsync</c>, which returns once the seed is queryable, and read back through
/// <c>OpenSession()</c>. A test of an HTTP endpoint boots a host on the same database with
/// <c>SparkEndpointFactory</c>. The MintPlayer.Spark.Testing README has the rest.
/// </summary>
public class PersonTests : SparkTestDriver<SparkAppContext>
{
    /// <summary>The model the store is readied with. On SQL Server and PostgreSQL the test database's tables come from it.</summary>
    private static readonly EntityTypeFile PersonModel = new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = Guid.Parse("5f0c7a52-8a43-4f39-9d0e-3c1f2b6a7e10"),
            Name = "Person",
            ClrType = typeof(Person).FullName!,
            Breadcrumb = "{FirstName} {LastName}",
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.Parse("0b7e9d4c-2f61-4a8e-b5c3-91d2e6f4a8b1"), Name = "FirstName", DataType = "string" },
                new EntityAttributeDefinition { Id = Guid.Parse("c4a1f8e2-6d3b-4e97-8a5f-2b0c7d9e1f36"), Name = "LastName", DataType = "string" },
            ],
        },
    };

    protected override IEnumerable<EntityTypeFile> Models => [PersonModel];

    [Fact]
    public async Task A_stored_person_loads_back()
    {
        string? id = null;
        await SeedAsync(async session =>
        {
            var person = new Person { FirstName = "Ada", LastName = "Lovelace" };
            await session.StoreAsync(person);
            id = person.Id;
        });

        using var session = OpenSession();
        var loaded = await session.LoadAsync<Person>(id!);

        Assert.Equal("Lovelace", loaded?.LastName);
    }
}

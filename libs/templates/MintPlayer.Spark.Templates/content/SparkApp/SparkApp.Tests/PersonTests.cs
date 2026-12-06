using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;

namespace SparkApp.Tests;

/// <summary>
/// A sample test. It runs on <c>SparkTestDriver</c>, so it holds no store code: each test gets its own database on the
/// store whose testing package this project references, and <c>SparkEndpointFactory</c> boots a Spark host on it, in process. The host is
/// given the model it serves; call its endpoints through <c>CreateClient()</c>. The MintPlayer.Spark.Testing README has
/// the rest.
/// </summary>
public class PersonTests : SparkTestDriver
{
    /// <summary>The model the host serves. On SQL Server and PostgreSQL the test database's tables come from it.</summary>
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

    [Fact]
    public async Task A_stored_person_loads_back()
    {
        await using var host = new SparkEndpointFactory<SparkAppContext>(Database, [PersonModel]);
        string? id = null;
        await host.SeedAsync(async session =>
        {
            var person = new Person { FirstName = "Ada", LastName = "Lovelace" };
            await session.StoreAsync(person);
            id = person.Id;
        });

        using var scope = host.CreateScope();
        var loaded = await scope.ServiceProvider.GetRequiredService<ISparkSession>().LoadAsync<Person>(id!);

        Assert.Equal("Lovelace", loaded?.LastName);
    }
}

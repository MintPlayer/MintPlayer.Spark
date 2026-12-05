using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Storage;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Seeds a Spark host's store, whichever it is, from JSON fixture files in RavenDB's query-result format (#756 A7):
/// <c>{ "Results": [ { "@metadata": { "@id": "people/1", "@collection": "People" }, ... } ] }</c>. The files a
/// RavenDB-only test imports with <c>JsonFixtureImporter</c> seed InMemory, SQL Server and PostgreSQL as well.
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item>Each entry becomes the stored type whose collection <c>@collection</c> names, among the host's stored types
/// (<see cref="ISparkStoredTypes"/>: the model's entity types and those a library adds), and is stored under
/// <c>@id</c> through <see cref="ISparkSession"/>. A collection no stored type has is an error: a table store has
/// nowhere to put it.</item>
/// <item>The payload is read with the stores' own document conventions: enums by name, strings as written. A
/// <see cref="DateTimeOffset"/> is read with the offset it is written with (<c>"2027-03-01T09:00:00.0000000-05:00"</c>),
/// never as the machine's local time. The store then keeps what it keeps: PostgreSQL's <c>timestamptz</c> holds the
/// instant, which reads back at offset 0.</item>
/// <item>A field the type does not declare is dropped, where RavenDB's own importer keeps it. Metadata other than
/// <c>@id</c> and <c>@collection</c> is not read.</item>
/// </list>
/// </remarks>
public static class SparkJsonFixtures
{
    /// <summary>
    /// Stores the fixtures' documents in one save, then waits until <paramref name="database"/> reports every index
    /// caught up, so the next query sees them.
    /// </summary>
    /// <param name="services">The host's services: <c>factory.Services</c>, <c>SparkEndpointFactory</c>'s host.</param>
    public static async Task ImportAsync(IServiceProvider services, ISparkTestDatabase database, params string[] filePaths)
    {
        ArgumentNullException.ThrowIfNull(database);
        await ImportAsync(services, filePaths);
        await database.WaitForConsistencyAsync(services);
    }

    /// <summary>Stores the fixtures' documents in one save, without waiting for indexes.</summary>
    public static async Task ImportAsync(IServiceProvider services, params string[] filePaths)
    {
        ArgumentNullException.ThrowIfNull(services);
        if (filePaths.Length == 0)
            return;

        using var scope = services.CreateScope();
        var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();
        var types = scope.ServiceProvider.GetRequiredService<ISparkStoredTypes>().Types
            .ToLookup(session.GetCollectionName, StringComparer.OrdinalIgnoreCase);

        foreach (var path in filePaths)
        {
            // DateParseHandling.None: a fixture's strings are read as written, not as the machine's local time.
            using var reader = new JsonTextReader(new StringReader(await File.ReadAllTextAsync(path))) { DateParseHandling = DateParseHandling.None };
            var results = JObject.Load(reader)["Results"] as JArray
                ?? throw new InvalidOperationException($"Fixture '{path}' has no 'Results' array.");

            foreach (var entry in results.OfType<JObject>())
            {
                var metadata = entry["@metadata"] as JObject
                    ?? throw new InvalidOperationException($"A fixture entry in '{path}' has no '@metadata'.");
                var id = metadata.Value<string>("@id")
                    ?? throw new InvalidOperationException($"A fixture entry in '{path}' has no '@id'.");
                var collection = metadata.Value<string>("@collection")
                    ?? throw new InvalidOperationException($"'{id}' in '{path}' has no '@collection'.");
                var type = types[collection].ToArray() switch
                {
                    [var single] => single,
                    [] => throw new InvalidOperationException(
                        $"'{id}' in '{path}' is in the collection '{collection}', which no stored type of this host has. A stored type comes from the app model, or from a library that adds it."),
                    var several => throw new InvalidOperationException(
                        $"'{id}' in '{path}' is in the collection '{collection}', which {several.Length} stored types share: {string.Join(", ", several.Select(t => t.Name))}."),
                };

                var payload = (JObject)entry.DeepClone();
                payload.Remove("@metadata");
                await session.StoreAsync(SparkDocumentJson.Deserialize(payload.ToString(Formatting.None), type), id);
            }
        }

        await session.SaveChangesAsync();
    }
}

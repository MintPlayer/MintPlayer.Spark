using System.Text.Json.Nodes;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// The replication pair SqlDemo → Readings in the E2E suite (#756 M2b, PRD D11): both hosts register in one registry, a
/// database of its own on the PostgreSQL test server, which <see cref="SqlDemoE2ECollectionFixture"/> creates.
/// </summary>
internal static class SqlDemoModules
{
    /// <summary>Points a host's replication at <paramref name="registry"/>, as <paramref name="moduleName"/>.</summary>
    public static void Configure(JsonObject settings, SparkAppHostContext context, string moduleName, string? registry)
    {
        if (registry is null)
            throw new InvalidOperationException($"{moduleName}'s host needs the registry's connection string before it starts.");

        settings["Spark"]!["Replication"] = new JsonObject
        {
            ["ModuleName"] = moduleName,
            // The http URL: replication's client validates server certificates, and the hosts' own are self-signed.
            ["ModuleUrl"] = context.HttpUrl,
            // The other module is found within a second, not the default half minute.
            ["FeedCheckInterval"] = "00:00:01",
            // A registered module is trusted without a certificate. ReplicationEndpointAuthTests covers the certificate.
            ["ClientCertificate"] = new JsonObject { ["Mode"] = "Development" },
        };
        settings["ConnectionStrings"]!["SparkModules"] = registry;
    }
}

using System.Text.Json;
using System.Text.Json.Nodes;
using MintPlayer.Spark.Replication;
using MintPlayer.Spark.Testing;
using Raven.Client.Documents;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Operations.CompareExchange;
using Raven.Client.ServerWide.Operations;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Runs the Fleet demo app on <see cref="SparkAppTestHost"/>. Adds what only Fleet needs: the shared
/// replication registry and settings, the JWT audience and the issuer it trusts, and the
/// seeding helpers for modules.
/// </summary>
public sealed class FleetTestHost : SparkAppTestHost
{
    public static readonly SparkAppDescriptor Fleet = new(
        AppName: "Fleet",
        ProjectDirectory: Path.Combine("apps", "Fleet", "Fleet"),
        ProjectFileName: "Fleet.csproj",
        DatabasePrefix: "SparkFleetE2E",
        CoverageSlug: "fleet")
    {
        UsesMailPickup = true,
    };

    public FleetTestHost() : base(Fleet) { }

    /// <summary>
    /// Cross-module certificate enforcement. Defaults to <c>Production</c> — the strict setting, so
    /// the shared host keeps proving that an uncertificated caller is refused. A host that needs to
    /// exercise what happens <i>after</i> authentication succeeds sets <c>Development</c>, which
    /// accepts any caller naming a registered module.
    /// </summary>
    /// <remarks>
    /// <see cref="SparkAppTestHost.EnvironmentName"/> must not be <c>Development</c> for the same reason:
    /// <c>SparkReplicationCertificateMode.Auto</c> resolves to Development there, which would silently
    /// relax the certificate requirement the default host exists to prove.
    /// </remarks>
    public SparkReplicationCertificateMode CertificateMode { get; init; } = SparkReplicationCertificateMode.Production;

    private string TestModulesDatabase => $"SparkModulesE2E-{Suffix}";

    /// <summary>Base URL of the running Fleet instance (HTTPS, self-signed).</summary>
    public string FleetUrl => AppUrl;

    /// <summary>
    /// The plain-http base URL.
    /// </summary>
    public string FleetHttpUrl => AppHttpUrl;

    protected override IEnumerable<string> ExtraDatabases => [TestModulesDatabase];

    /// <summary>
    /// The issuer whose tokens Fleet accepts (<c>Spark:JwtBearer:Authority</c>), typically a running
    /// <see cref="SparkIdTestHost"/>'s http URL. Null leaves bearer tokens off, as in the shared host.
    /// </summary>
    public string? JwtBearerAuthority { get; init; }

    /// <summary>
    /// Fleet as its AI agents' authorization server (MCP setup 3, <c>idp.ForMcp()</c> in <c>Program.cs</c>): the issuer and
    /// the MCP canonical URL its Development settings carry, pointed at this host. Off in the shared host, whose
    /// <c>/mcp</c> takes personal access tokens only.
    /// </summary>
    public bool AgentAuthorizationServer { get; init; }

    protected override Task ConfigureAppSettings(JsonObject settings, SparkAppHostContext context)
    {
        var spark = settings["Spark"]!.AsObject();
        spark["Replication"] = new JsonObject
        {
            ["ModuleName"] = "Fleet",
            ["ModuleUrl"] = context.HttpsUrl,
            ["Registry"] = new JsonObject
            {
                ["Urls"] = new JsonArray(context.RavenUrls[0]),
                ["Database"] = TestModulesDatabase,
            },
            // A seeded consumer's feed is picked up within a second, not the default half minute.
            ["FeedCheckInterval"] = "00:00:01",
            ["ClientCertificate"] = new JsonObject { ["Mode"] = CertificateMode.ToString() },
        };
        if (JwtBearerAuthority is not null)
            spark["JwtBearer"] = new JsonObject { ["Authority"] = JwtBearerAuthority, ["Audience"] = "fleet-api" };

        if (AgentAuthorizationServer)
        {
            // The base settings hold the provider's rate limits; the issuer joins them. Keys are generated into the
            // per-host database at first start, protected by the host's Data Protection key ring.
            spark["IdentityProvider"]!.AsObject()["Issuer"] = context.HttpsUrl;
            spark["Mcp"] = new JsonObject { ["CanonicalUrl"] = context.HttpsUrl + "/mcp" };
        }

        return Task.CompletedTask;
    }

    /// <summary>
    /// Registers a module in the shared replication registry, the way a real module registers itself at startup (#766
    /// D11): a compare-exchange value per module, and the module's name in the registry's index. Cross-module endpoints
    /// refuse a caller naming a module with no entry here, so this is the difference between "unknown module" and "known
    /// but maybe unauthorized", which are the two refusals worth telling apart.
    /// </summary>
    /// <param name="feeds">Collections of Fleet's the module copies, each with the members it holds (same name on both
    /// sides). Fleet's feed manager reads them and feeds the module.</param>
    public async Task SeedModuleAsync(string moduleName, string? clientCertificateThumbprint = null, params (string Collection, string[] Members)[] feeds)
    {
        using var registry = OpenRegistry();
        var module = new JsonObject
        {
            ["Name"] = moduleName,
            ["Url"] = $"https://localhost:1/{moduleName}",
            ["CertificateThumbprint"] = clientCertificateThumbprint,
            ["StoreProvider"] = "RavenDB",
            ["RavenUrls"] = new JsonArray(RavenServer.Store.Urls.Select(u => (JsonNode?)JsonValue.Create(u)).ToArray()),
            ["RavenDatabase"] = $"{moduleName}-e2e",
            ["Feeds"] = new JsonArray(feeds.Select(feed => (JsonNode?)new JsonObject
            {
                ["SourceModule"] = "Fleet",
                ["Collection"] = feed.Collection,
                ["Members"] = new JsonArray(feed.Members.Select(m => (JsonNode?)new JsonObject { ["Copy"] = m, ["Source"] = m }).ToArray()),
            }).ToArray()),
            ["RegisteredAtUtc"] = DateTime.UtcNow,
        };

        // A consumer's database must exist, or the ETL task to it reports an error and the pair falls back to HTTP (D13).
        if (feeds.Length > 0)
        {
            try
            {
                await RavenServer.Store.Maintenance.Server.SendAsync(new CreateDatabaseOperation(new Raven.Client.ServerWide.DatabaseRecord($"{moduleName}-e2e")));
            }
            catch (Raven.Client.Exceptions.ConcurrencyException)
            {
                // Seeded by an earlier test of the collection.
            }
        }

        var key = ModuleKey(moduleName);
        await UpdateAsync(registry, key, _ => module.ToJsonString());
        await UpdateAsync(registry, IndexKey, current =>
        {
            var names = current is null ? [] : JsonSerializer.Deserialize<List<string>>(current)!;
            if (!names.Contains(moduleName, StringComparer.OrdinalIgnoreCase))
                names.Add(moduleName);
            return JsonSerializer.Serialize(names);
        });

        // Read back. A seeding helper that silently writes nowhere turns every downstream assertion into a mystery: the
        // failure surfaces as "the endpoint refused a registered module", which reads like the product is broken.
        var stored = await registry.Operations.SendAsync(new GetCompareExchangeValueOperation<string>(key));
        if (stored?.Value is null)
            throw new InvalidOperationException(
                $"Seeded module '{moduleName}' is not readable at '{key}' in '{TestModulesDatabase}'. Registry: {await DescribeModulesAsync()}");
    }

    /// <summary>Everything in the replication registry, for failure messages.</summary>
    public async Task<string> DescribeModulesAsync()
    {
        using var registry = OpenRegistry();
        var values = await registry.Operations.SendAsync(new GetCompareExchangeValuesOperation<string>(RegistryPrefix, 0, 100));
        return $"db='{TestModulesDatabase}' urls=[{string.Join(",", RavenServer.Store.Urls)}] "
             + string.Join(" ", values.Select(v => $"{v.Key}={v.Value.Value}"));
    }

    /// <summary>The state of the pair Fleet → <paramref name="consumer"/> in the registry (mode, reason, errors), or null.</summary>
    public async Task<string?> PairStateAsync(string consumer)
    {
        using var registry = OpenRegistry();
        var value = await registry.Operations.SendAsync(
            new GetCompareExchangeValueOperation<string>($"{RegistryPrefix}pairs/fleet/{consumer.ToLowerInvariant()}"));
        return value?.Value;
    }

    private const string RegistryPrefix = "spark-replication/";
    private const string IndexKey = RegistryPrefix + "index";

    private static string ModuleKey(string name) => $"{RegistryPrefix}modules/{name.ToLowerInvariant()}";

    private IDocumentStore OpenRegistry()
        => new DocumentStore { Urls = RavenServer.Store.Urls, Database = TestModulesDatabase }.Initialize();

    /// <summary>A compare-and-swap of one registry value, retried while another writer (Fleet itself) gets there first.</summary>
    private static async Task UpdateAsync(IDocumentStore registry, string key, Func<string?, string> update)
    {
        for (var attempt = 0; attempt < 20; attempt++)
        {
            var current = await registry.Operations.SendAsync(new GetCompareExchangeValueOperation<string>(key));
            var result = await registry.Operations.SendAsync(
                new PutCompareExchangeValueOperation<string>(key, update(current?.Value), current?.Index ?? 0));
            if (result.Successful)
                return;
        }
        throw new InvalidOperationException($"The registry value '{key}' kept changing.");
    }

    /// <summary>
    /// Rewrites one app document's CLR-type metadata to a name no assembly in this process can
    /// resolve, then waits for indexing.
    /// <para>
    /// Reproduces the shape a document takes when it was not written by this app's session — a raw
    /// put, a bulk insert, a Smuggler import, an ETL — or when its entity type has since been
    /// renamed or moved to another assembly. RavenDB cannot recover the type on load then, which is
    /// the condition that turned a row-ruled query over a projected entity into an HTTP 500 (#281).
    /// </para>
    /// <para>
    /// Patches server-side rather than through a session, and verifies the read-back. A session
    /// write does not work here: the client re-derives <c>Raven-Clr-Type</c> from the entity it is
    /// serializing, so it silently overwrites the value and the caller's test passes having proved
    /// nothing. A helper that can quietly do nothing is the same failure this test exists to catch,
    /// so it throws instead.
    /// </para>
    /// </summary>
    public async Task SetUnresolvableClrTypeAsync(string documentId)
    {
        const string ghostType = "Ghost.Fleet.Entities.Car, Ghost.Fleet";

        using var appStore = OpenAppStore();

        var status = await appStore.Operations.SendAsync(new PatchOperation(
            documentId,
            changeVector: null,
            new PatchRequest
            {
                Script = "this['@metadata']['Raven-Clr-Type'] = args.clrType;",
                Values = { ["clrType"] = ghostType },
            }));

        if (status is not (PatchStatus.Patched or PatchStatus.NotModified))
            throw new InvalidOperationException($"Patching '{documentId}' in '{TestDatabase}' returned {status}.");

        using (var session = appStore.OpenAsyncSession())
        {
            var reloaded = await session.LoadAsync<object>(documentId)
                ?? throw new InvalidOperationException($"Document '{documentId}' not found in '{TestDatabase}'.");
            var actual = session.Advanced.GetMetadataFor(reloaded)
                .GetString(Raven.Client.Constants.Documents.Metadata.RavenClrType);
            if (actual != ghostType)
                throw new InvalidOperationException(
                    $"Expected '{documentId}' to carry CLR type '{ghostType}' but it carries '{actual}'.");
        }

        await appStore.WaitForIndexingAsync(TestDatabase);
    }
}

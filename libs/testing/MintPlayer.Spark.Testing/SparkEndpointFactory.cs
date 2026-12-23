using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Extensions;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Boots a minimal in-memory Spark host on an <see cref="ISparkTestDatabase"/>: a test driver's database, or a
/// RavenDB store wrapped with <c>store.AsSparkTestDatabase()</c> (MintPlayer.Spark.Testing.RavenDB). The database's
/// provider registers itself inside <c>AddSpark</c>, as an app's <c>UseRavenDb()</c> or <c>UseSqlServer()</c> does.
/// Each instance writes its model JSON files into a per-test temp content root so
/// <c>ModelLoader</c> sees only the entity types declared by the fixture.
///
/// Uses <see cref="TestServer"/>/<see cref="IHost"/> directly rather than
/// <c>WebApplicationFactory&lt;TEntryPoint&gt;</c> — the latter requires the host assembly to
/// expose a <c>Main</c> entry point, which a library-level test project doesn't have.
///
/// <typeparamref name="TContext"/> is the <see cref="SparkContext"/> subclass your tests
/// expose to Spark (e.g. a context with <c>IQueryable&lt;Person&gt; People</c>).
/// Library code lives here so downstream test projects only write a thin subclass, or
/// construct <c>SparkEndpointFactory&lt;TMyContext&gt;</c> directly with no boilerplate.
/// </summary>
public class SparkEndpointFactory<TContext> : IAsyncDisposable
    where TContext : SparkContext
{
    private readonly IHost _host;
    private readonly string _contentRoot;

    /// <summary>
    /// The Data Protection key folder every host of this process uses.
    /// </summary>
    /// <remarks>
    /// It used to be a folder in each host's content root, so every boot generated a key and wrote
    /// its XML: Data Protection creates the key ring eagerly at host start. Shared, the first host
    /// writes the key and the others read it. In one paired measurement (M8 item 13) host start fell
    /// from ~48 ms to ~29 ms of wall time per boot with the same thread CPU: the saving is mostly the
    /// blocking file write and folder churn. This is the production shape of several instances behind
    /// one key ring, and the application discriminator was already the same for every test host (the
    /// entry assembly, <c>testhost</c>), so only the key differs from before. Per process rather
    /// than one fixed folder, so concurrent test projects and earlier runs never meet; deleted at
    /// process exit, best effort.
    /// </remarks>
    private static readonly Lazy<string> SharedDataProtectionKeysPath = new(() =>
    {
        var path = Path.Combine(Path.GetTempPath(), $"spark-endpoint-tests-dataprotection-{Environment.ProcessId}");
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            try { Directory.Delete(path, recursive: true); }
            catch { /* Best-effort cleanup */ }
        };
        return path;
    });

    /// <param name="database">The database the host runs on; the factory does not dispose it.</param>
    /// <param name="models">Entity type definitions; serialized into <c>App_Data/Model/*.json</c>.</param>
    /// <param name="configureServices">
    /// Optional hook invoked after the built-in registrations (AddRouting, AddSpark, the database's services).
    /// Use it to register custom actions classes, options, or swap services for mocks without forking
    /// the factory.
    /// </param>
    /// <param name="configureSpark">
    /// Optional hook invoked inside <c>AddSpark</c>, after the context is set. This is where Spark
    /// <em>modules</em> are added — authentication, the identity provider, messaging — since those
    /// are <see cref="ISparkBuilder"/> extensions and therefore unreachable from
    /// <paramref name="configureServices"/>. Endpoints and middleware a module registers on the
    /// builder's registry flow into the pipeline automatically.
    /// </param>
    /// <param name="security">
    /// The <c>security.json</c> the host boots with. Defaults to
    /// <see cref="SparkTestSecurity.Permissive"/> — everything not explicitly denied, to both well-known roles — so
    /// an endpoint test that is not about authorization exercises the endpoint under an
    /// "everyone can" baseline, as it always has.
    /// <para>
    /// This is the normal seam for a test that IS about authorization: state the rights the way an
    /// application states them. <c>configureServices</c> still runs last, so a test needing a
    /// predicate or a record of what was asked can additionally swap <c>IAccessControl</c> — see
    /// <see cref="SparkTestAccessControl"/>.
    /// </para>
    /// </param>
    /// <param name="configureIndexCatalog">
    /// Optional hook to register fixture indexes/projections into the <see cref="IIndexCatalog"/>.
    /// Runs before <c>UseSpark()</c> freezes the catalog — fixture indexes are nested test classes
    /// the assembly scan must not discover wholesale (fixtures for the catalog's own error cases
    /// would fail every host), so arming is explicit and per fixture.
    /// <para>
    /// Arming is also what <em>deploys</em> a fixture index: see <paramref name="deployAllIndexes"/>.
    /// </para>
    /// </param>
    /// <param name="deployAllIndexes">
    /// <c>false</c> (the default): the host deploys only the indexes this test can need — every
    /// top-level index, every index from a module or framework assembly, and the nested fixture
    /// indexes armed through <paramref name="configureIndexCatalog"/>. A fixture index nested in a
    /// test class of <typeparamref name="TContext"/>'s assembly that is NOT armed is skipped.
    /// <c>true</c>: deploy everything, as every host did before this filter existed.
    /// <para>
    /// Why: each host boots against a fresh database, and deploying the test assembly's ~35 fixture
    /// indexes into every one of them was 32% of <c>MintPlayer.Spark.Tests</c>' thread time (0.96 s of
    /// a 1.15 s boot) for indexes almost no test queried. Only the <em>deployment</em> is narrowed;
    /// the index catalog and the model hash still see every index.
    /// </para>
    /// <para>
    /// Why nested types only: a consumer whose <typeparamref name="TContext"/> lives in its
    /// <em>application</em> assembly declares its real indexes as top-level classes, and they must
    /// keep deploying without the consumer doing anything. Fixture indexes are declared inside the
    /// test class that uses them. A skipped index fails loudly — RavenDB's
    /// <c>IndexDoesNotExistException</c> — never silently.
    /// </para>
    /// </param>
    public SparkEndpointFactory(
        ISparkTestDatabase database,
        IEnumerable<EntityTypeFile> models,
        Action<IServiceCollection>? configureServices = null,
        Action<ISparkBuilder>? configureSpark = null,
        string environment = "Testing",
        Action<MintPlayer.Spark.Services.IIndexCatalog>? configureIndexCatalog = null,
        SparkTestSecurity? security = null,
        bool deployAllIndexes = false,
        bool requireAccessRules = false)
    {
        ArgumentNullException.ThrowIfNull(database);
        Database = database;
        ArgumentNullException.ThrowIfNull(models);

        _contentRoot = Path.Combine(Path.GetTempPath(), "spark-endpoint-tests-" + Guid.NewGuid().ToString("N"));
        var modelDir = SparkAppData.Path(_contentRoot, "Model");
        Directory.CreateDirectory(modelDir);

        foreach (var model in models)
        {
            var path = Path.Combine(modelDir, model.PersistentObject.Name + ".json");
            File.WriteAllText(path, JsonSerializer.Serialize(model, new JsonSerializerOptions { WriteIndented = true }));
        }

        // In the constructor, beside the model files, and NOT deferred like the hash file below:
        // unlike the hash this depends on nothing AddSpark registered, and it has to be on disk
        // before _host.Start() reaches the startup gate.
        security ??= SparkTestSecurity.Permissive;
        SparkTestSecurityFile.Write(_contentRoot, security);

        // Filled in Configure, from what configureIndexCatalog registers, before UseSpark deploys.
        var armedIndexTypes = new HashSet<Type>();

        _host = new HostBuilder()
            // Test hosts run outside Development, where Spark refuses an unpersisted Data Protection
            // key ring (#460, D5). One folder per test process, shared by its hosts: see
            // SharedDataProtectionKeysPath for why not one per host.
            .ConfigureAppConfiguration(configuration => configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Spark:DataProtection:KeysPath"] = SharedDataProtectionKeysPath.Value,
            }))
            .ConfigureWebHost(webHost =>
            {
                webHost
                    .UseTestServer()
                    .UseContentRoot(_contentRoot)
                    // Overridable because some modules legitimately behave differently by
                    // environment — the identity provider refuses to invent a signing key
                    // outside Development, which is correct in production and unhelpful in a
                    // test that only wants to exercise the protocol flow.
                    .UseEnvironment(environment)
                    .ConfigureServices(services =>
                    {
                        services.AddRouting();
                        // A fixture model declares only the types its test is about (#912, D5).
                        services.AddSingleton(new MintPlayer.Spark.Services.AccessRuleCoverageOptions(requireAccessRules));
                        services.AddSpark(spark =>
                        {
                            // The database's provider, pointed at that database by ConfigureServices below.
                            database.UseProvider(spark);
                            spark.UseContext<TContext>();
                            // Before configureSpark, so a fixture can still replace or clear it.
                            if (!deployAllIndexes)
                                spark.Registry.IndexDeploymentFilter = CreateIndexDeploymentFilter(armedIndexTypes);
                            configureSpark?.Invoke(spark);
                        });

                        // Written here rather than in the constructor. The startup check fails closed
                        // on a missing hash file, so a host built from fixture models needs one that
                        // matches them — but it has to be computed AFTER AddSpark returns, or a
                        // module (or configureSpark) that declares an index assembly would be
                        // invisible to the value written while being visible to the check verifying
                        // it, and every test host would fail the gate with no obvious cause.
                        // The fixture-armed catalog must feed the hash writer too: the startup check
                        // recomputes the shape through the runtime catalog, and a projection the
                        // writer never saw would read as model drift.
                        MintPlayer.Spark.SparkDevelopmentExtensions.WriteSparkModelHashes(
                            typeof(TContext), _contentRoot, services, configureIndexCatalog);

                        database.ConfigureServices(services);

                        // One PBKDF2 iteration instead of Identity's 100,000. Every register, sign-in
                        // and password check in a test host otherwise burns tens of milliseconds of
                        // CPU, on a suite that is CPU-bound. The hash records its own iteration count,
                        // so verification is unaffected; before configureServices, so a test about
                        // hashing can set it back.
                        services.Configure<Microsoft.AspNetCore.Identity.PasswordHasherOptions>(o => o.IterationCount = 1);

                        // Before configureServices, so a test that swaps IAccessControl itself still wins.
                        security.ApplyBaseline(services);

                        configureServices?.Invoke(services);
                    })
                    .Configure(app =>
                    {
                        if (configureIndexCatalog is not null)
                        {
                            // Diffed rather than assumed empty: whatever the fixture added is what it armed.
                            var catalog = app.ApplicationServices.GetRequiredService<MintPlayer.Spark.Services.IIndexCatalog>();
                            var before = catalog.GetAllEntries().Select(e => e.IndexType).ToHashSet();
                            configureIndexCatalog(catalog);
                            armedIndexTypes.UnionWith(catalog.GetAllEntries().Select(e => e.IndexType).Where(t => !before.Contains(t)));
                        }
                        app.UseRouting();
                        app.UseSpark();
                        app.UseEndpoints(endpoints => endpoints.MapSpark());
                    });
            })
            .Build();

        _host.Start();

        AssertSecurityFileWasLoaded(security);
    }

    /// <summary>
    /// Confirms the host actually read the file this factory wrote.
    /// </summary>
    /// <remarks>
    /// Without this the override is unfalsifiable: a host that silently ignored the file would
    /// make every authorization test vacuously green, and a deny-all test would pass for the wrong
    /// reason. Compares the rights count rather than the bytes, because the loader parses and the
    /// serializer round-trip need not be byte-identical.
    /// </remarks>
    private void AssertSecurityFileWasLoaded(SparkTestSecurity security)
    {
        // Counted on the file as written, not through the typed model: a right's groupId may be a token or a
        // slot (`dashboards:administrators`), which the typed Right's Guid cannot hold.
        var expected = System.Text.Json.Nodes.JsonNode.Parse(
            security.Build(), new System.Text.Json.Nodes.JsonNodeOptions { PropertyNameCaseInsensitive = true })!.AsObject();
        var expectedRights = expected["rights"] is System.Text.Json.Nodes.JsonArray rights ? rights.Count : 0;
        var expectedGroups = expected["groups"] is System.Text.Json.Nodes.JsonObject groups ? groups.Count : 0;

        var loaded = _host.Services
            .GetRequiredService<Abstractions.Authorization.ISecurityConfigurationLoader>()
            .GetConfiguration();

        // The application's own rights: the libraries' grants compose underneath (composition D4).
        var loadedOwn = loaded.Rights.Count(r => r.Layer is null);
        if (loadedOwn != expectedRights || loaded.Groups.Count != expectedGroups)
        {
            throw new InvalidOperationException(
                "SparkEndpointFactory wrote a security.json the host did not load "
                + $"(expected {expectedRights} rights in {expectedGroups} groups, "
                + $"loaded {loadedOwn} in {loaded.Groups.Count}). Every authorization "
                + "assertion in this fixture would be meaningless.");
        }
    }

    /// <summary>
    /// The default deployment filter: skip a nested index type of the test assemblies unless the
    /// fixture armed it. See the <c>deployAllIndexes</c> parameter for the rationale.
    /// </summary>
    /// <remarks>
    /// "The test assemblies" are <typeparamref name="TContext"/>'s assembly and the entry assembly,
    /// the two <c>ResolveIndexAssemblies</c> contributes on behalf of the test rather than a module
    /// (<c>testhost</c> under vstest, which declares no indexes). Nested indexes in any other assembly
    /// still deploy: a module's internals are not this fixture's to prune.
    /// </remarks>
    private static Func<Type, bool> CreateIndexDeploymentFilter(IReadOnlySet<Type> armedIndexTypes)
    {
        var contextAssembly = typeof(TContext).Assembly;
        var entryAssembly = System.Reflection.Assembly.GetEntryAssembly();

        return indexType =>
            indexType.DeclaringType is null
            || (indexType.Assembly != contextAssembly && indexType.Assembly != entryAssembly)
            || armedIndexTypes.Contains(indexType);
    }

    /// <summary>The database this host runs on.</summary>
    public ISparkTestDatabase Database { get; }

    public HttpClient CreateClient() => _host.GetTestClient();

    /// <summary>
    /// The host's <see cref="TestServer"/>, for a caller that needs its own handler, e.g. one host calling another with a
    /// client certificate: <c>Server.CreateHandler(context =&gt; context.Connection.ClientCertificate = certificate)</c>.
    /// </summary>
    public TestServer Server => _host.GetTestServer();

    /// <summary>
    /// Writes through the host's own store, in a session of its own, then waits until every query sees it
    /// (<see cref="WaitForConsistencyAsync"/>). The provider-neutral way to seed a test.
    /// </summary>
    public async Task SeedAsync(Func<ISparkSession, Task> seed, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(seed);
        using (var session = GetService<ISparkStore>().OpenSession())
        {
            await seed(session);
            await session.SaveChangesAsync(cancellationToken);
        }
        await WaitForConsistencyAsync(timeout, cancellationToken);
    }

    /// <summary>
    /// A session on the host's store, to read or change what the host wrote. Dispose it. Unlike <see cref="GetService{T}"/>
    /// on <c>ISparkSession</c>, every call is a session of its own.
    /// </summary>
    public ISparkSession OpenSession() => GetService<ISparkStore>().OpenSession();

    /// <summary>
    /// Seeds the host's store from JSON fixture files in RavenDB's query-result format, then waits until every query
    /// sees them (#756 A7). The same files seed every store: see <see cref="SparkJsonFixtures"/>.
    /// </summary>
    public Task SeedFromJsonAsync(params string[] filePaths) => SparkJsonFixtures.ImportAsync(_host.Services, Database, filePaths);

    /// <summary>Returns once what the host wrote is visible to every query: RavenDB's indexes are up to date.</summary>
    public Task WaitForConsistencyAsync(TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => Database.WaitForConsistencyAsync(_host.Services, timeout, cancellationToken);

    /// <summary>
    /// A WebSocket client against the in-memory server, for the live socket (<c>/spark/live</c>). Set
    /// <see cref="WebSocketClient.ConfigureRequest"/> to add a cookie or another header to the handshake.
    /// </summary>
    public WebSocketClient CreateWebSocketClient() => _host.GetTestServer().CreateWebSocketClient();

    /// <summary>
    /// Resolves from the <b>root</b> provider, so a scoped service resolved here lives as long as
    /// the factory does.
    /// </summary>
    /// <remarks>
    /// ⚠️ <see cref="ISparkSession"/> is scoped, and so is
    /// everything built on it (<c>IDatabaseAccess</c> among them). Resolving one here and reusing it
    /// across several saves means <b>one session for the whole test</b> — and a session has an
    /// identity map, so a document it already loaded comes back as the tracked instance, not as it
    /// currently is on disk. A test that changes a document out of band (a background stamp, a
    /// second session) and then saves through that same instance is asserting against a stale entity
    /// and will conclude the save lost data it never saw. Real requests get a scope each, so use
    /// <see cref="CreateScope"/> to model more than one of them.
    /// </remarks>
    public T GetService<T>() where T : notnull => _host.Services.GetRequiredService<T>();

    /// <summary>
    /// A fresh DI scope — the test-side equivalent of one HTTP request, with its own
    /// <see cref="ISparkSession"/>. Dispose it when the
    /// "request" is over. See the remarks on <see cref="GetService{T}"/> for why this matters.
    /// </summary>
    public IServiceScope CreateScope() => _host.Services.CreateScope();

    /// <summary>
    /// Performs a warmup GET so Spark's antiforgery middleware writes both the antiforgery
    /// validation cookie (<c>.AspNetCore.Antiforgery.*</c>) and the readable <c>XSRF-TOKEN</c>
    /// cookie. Returns the raw <c>Cookie</c> header value (combining both cookies) and the
    /// <c>X-XSRF-TOKEN</c> request token to attach to mutating requests.
    /// <see cref="TestServer"/>'s HttpClient does not auto-manage cookies, so callers must thread
    /// these through explicitly. <c>SparkClient</c> (MintPlayer.Spark.Client) does it for you and can
    /// re-prime after a login, which is why the wrapper that used to live here is gone.
    /// </summary>
    public async Task<(string CookieHeader, string XsrfToken)> MintAntiforgeryAsync()
    {
        using var client = CreateClient();
        var response = await client.GetAsync("/spark");

        if (!response.Headers.TryGetValues("Set-Cookie", out var setCookies))
            throw new InvalidOperationException("Warmup request did not return any Set-Cookie headers.");

        string? antiforgeryCookie = null;
        string? xsrfToken = null;

        foreach (var raw in setCookies)
        {
            var nameValue = raw.Split(';', 2)[0];
            var eq = nameValue.IndexOf('=');
            if (eq < 0) continue;
            var name = nameValue[..eq];
            var value = nameValue[(eq + 1)..];

            if (name.StartsWith(".AspNetCore.Antiforgery", StringComparison.Ordinal))
                antiforgeryCookie = nameValue;
            else if (name == "XSRF-TOKEN")
            {
                xsrfToken = Uri.UnescapeDataString(value);
            }
        }

        if (antiforgeryCookie is null || xsrfToken is null)
            throw new InvalidOperationException(
                $"Warmup did not yield both antiforgery cookies. Got: '{string.Join(" | ", setCookies)}'");

        return (antiforgeryCookie + "; XSRF-TOKEN=" + Uri.EscapeDataString(xsrfToken), xsrfToken);
    }

    public async ValueTask DisposeAsync()
    {
        await _host.StopAsync();
        _host.Dispose();
        try
        {
            if (Directory.Exists(_contentRoot))
                Directory.Delete(_contentRoot, recursive: true);
        }
        catch
        {
            // Best-effort cleanup
        }
    }
}

using System.Reflection;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;
using Raven.Client.Exceptions.Database;
using Raven.Client.ServerWide;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// The driver pinned to RavenDB (#777 D8), for a test of RavenDB itself: its indexes, change vectors, revisions, raw
/// sessions. It runs on RavenDB whatever the test assembly's line names, and carries no <c>SparkDatabase=Any</c> trait,
/// so CI's SQL Server and PostgreSQL legs leave it out. A test that is not about RavenDB uses
/// <see cref="SparkTestDriver{TContext}"/> instead, and runs on every store.
/// </summary>
/// <remarks>
/// <para>
/// It is the neutral driver with RavenDB's provider fixed, so it has the same members (<c>Services</c>, the seeds, the
/// hooks) on <see cref="SparkStore"/>. <see cref="Store"/> is RavenDB's own client for the same database, and
/// <see cref="SeedAsync(Func{IAsyncDocumentSession, Task}, TimeSpan?)"/> writes through a raw session.
/// </para>
/// <para>
/// Setup and disposal run <strong>per test case</strong>: xUnit constructs a fresh instance for every <c>[Fact]</c> and
/// every <c>[Theory]</c> row, and each case that reads the store gets a database of its own on the process's one
/// embedded server. The database is created on the first read, so a case that never touches it costs no database at
/// all. Measured on the embedded test server (M8, 2026-10-02): 96 ms of server CPU per create/delete cycle for an empty
/// database, 115 ms with five documents, 204 ms with a static index and a query; 76 of 1,102 cases in Spark.Tests (7%)
/// never touched the store. Test parallelism is capped in <c>xunit.runner.json</c>: see that file before raising it.
/// </para>
/// <para>
/// RavenDB 7.x requires a licence even for the embedded server. It is read from <c>RAVENDB_LICENSE</c> (the JSON, or a
/// path to it) or a <c>raven-license.log</c> at the repository root; without one, <see cref="InitializeAsync"/> fails
/// naming both, unless <see cref="RequireLicense"/> is overridden.
/// </para>
/// </remarks>
public abstract class RavenSparkTestDriver<TContext> : SparkTestDriverBase<TContext>
    where TContext : SparkContext
{
    // Configuring the embedded server is shared with RavenSparkSharedDatabase and must happen exactly once per process,
    // so it lives in SparkEmbeddedServer's type initialiser rather than here.
    static RavenSparkTestDriver() => SparkEmbeddedServer.EnsureConfigured();

    private static readonly RavenSparkTestDatabaseProvider RavenDB = new();

    /// <summary>
    /// Whether a missing RavenDB licence fails the fixture. Defaults to <see langword="true"/>.
    /// <para>
    /// The default is the right one for a framework: a licence that was meant to be configured and is not should say
    /// so, naming <c>RAVENDB_LICENSE</c> and <c>raven-license.log</c>, rather than let a suite run in restricted mode
    /// and fail obscurely later.
    /// </para>
    /// <para>
    /// Override to <see langword="false"/> for a suite that must survive without one. The motivating case is fork pull
    /// requests: organization secrets are not exposed to <c>pull_request</c> runs from forks, so a contributor without
    /// a licence otherwise fails every RavenDB test, including the majority that touch no licensed feature. A
    /// licence-less embedded server does support store, load, query and update: measured, not assumed.
    /// </para>
    /// <para>
    /// This gates <em>this fixture's</em> hard failure, not the server's tolerance. An <b>invalid</b> licence still
    /// fails at startup regardless of this property, because a supplied licence is always validated. Server tolerance
    /// is decided once per process from whether a licence was found at all, so a single test run may freely mix strict
    /// and relaxed fixtures: the strict ones still fail loudly at their own <see cref="InitializeAsync"/>.
    /// </para>
    /// </summary>
    protected virtual bool RequireLicense => true;

    /// <summary>RavenDB, whatever the test assembly's line names.</summary>
    protected sealed override ISparkTestDatabaseProvider Provider => RavenDB;

    /// <summary>The licence is <see cref="InitializeAsync"/>'s to check, so <see cref="RequireLicense"/> can relax it.</summary>
    protected sealed override Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken)
        => Task.FromResult<ISparkTestDatabase>(new RavenSparkTestDatabase(RavenSparkTestDatabaseProvider.CreateStore(PreConfigureDatabase), owned: true));

    /// <summary>
    /// Changes the record of every database this driver creates, before it is created: its settings, such as the
    /// search engine. <c>RavenTestDriver</c>'s hook of the same name.
    /// </summary>
    protected virtual void PreConfigureDatabase(DatabaseRecord databaseRecord)
    {
    }

    /// <summary>
    /// RavenDB's client for this case's database, created on first read, with Spark's document-id conventions, as
    /// <c>AddSpark</c> installs them on the real store: a test sees the ids production would assign
    /// (<c>Trailers/{guid}</c>, <see cref="IHasNaturalId"/> derivation), not RavenDB's stock sequential ones.
    /// </summary>
    protected new IDocumentStore Store => ((RavenSparkTestDatabase)Database).Store;

    /// <summary>Spark's store on the same database, readied as the neutral driver's is.</summary>
    protected ISparkStore SparkStore => base.Store;

    /// <summary>
    /// Assemblies whose <c>AbstractIndexCreationTask</c> types are deployed at <see cref="InitializeAsync"/> and waited
    /// on. Default: none. Override to guarantee every test in the fixture sees its indexes live before the first
    /// <c>[Fact]</c> runs.
    /// </summary>
    protected virtual IEnumerable<Assembly> IndexAssemblies { get; } = [];

    /// <summary>
    /// Names of the indexes this fixture deployed, so <see cref="WaitForIndexesAsync"/> can insist they exist rather
    /// than accepting the vacuous "no index is stale" that an empty database always satisfies.
    /// </summary>
    private readonly List<string> deployedIndexNames = [];

    public override async Task InitializeAsync()
    {
        if (RequireLicense)
            LicenseHelper.EnsureAvailable();
        await base.InitializeAsync();

        var assemblies = IndexAssemblies as Assembly[] ?? IndexAssemblies.ToArray();
        if (assemblies.Length > 0)
            await DeployIndexesAsync(assemblies);
    }

    /// <summary>
    /// Waits until every index this fixture deployed is registered <b>and</b> every index in the database is up to date.
    /// <para>
    /// Prefer this over calling <see cref="RavenIndexingExtensions.WaitForIndexingAsync"/> on the store directly: it
    /// carries the fixture's declared index names, so a wait cannot pass because an index it was supposed to be waiting
    /// for was never deployed. Neither form can vouch for auto-indexes, which do not exist until a query creates them;
    /// RavenDB blocks on that first creation itself.
    /// </para>
    /// </summary>
    protected Task WaitForIndexesAsync(TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => Store.WaitForIndexingAsync(
            timeout: timeout,
            expectedIndexes: deployedIndexNames,
            cancellationToken: cancellationToken);

    /// <summary>
    /// RavenDB's <c>RavenTestDriver.WaitForIndexing</c>: every index of <paramref name="store"/>'s database up to date,
    /// none errored. Blocks.
    /// </summary>
    protected void WaitForIndexing(IDocumentStore store, TimeSpan? timeout = null)
        => RavenSparkTestDatabaseProvider.WaitForIndexing(store, timeout);

    /// <summary>
    /// Another database on the embedded server, with Spark's conventions, deleted when disposed. Dispose it.
    /// </summary>
    protected IDocumentStore GetDocumentStore() => RavenSparkTestDatabaseProvider.CreateStore(PreConfigureDatabase);

    /// <summary>
    /// Drops the test database without waiting for confirmation, then disposes the store.
    /// </summary>
    /// <remarks>
    /// <para>
    /// ⚠️ <b>This exists to stop teardown failing the suite under load.</b> Without it a full local
    /// run loses 20-35 tests out of ~2,500 to
    /// <c>RavenException : TimeoutException: Waited for 00:00:15 for task with index N to complete.
    /// Last commit index is: M</c> — always in teardown, never the same tests twice, and never the
    /// tests that were actually changed.
    /// </para>
    /// <para>
    /// <b>The cause is CPU starvation</b>, established by reproducing it on demand rather than by
    /// reasoning. It needs exactly three ingredients together, and removing any one stops it
    /// reproducing: a saturated machine, concurrent teardowns (four workers, matching
    /// <c>maxParallelThreads: 0.5x</c> on eight cores), and — the one that eluded several attempts —
    /// <b>each database carrying an index, documents and a query</b>. An idle database deletes in
    /// 0.1 s even on a fully starved machine; one with an index takes <b>21.8 s</b>. Deleting is
    /// cheap; deleting something the server is still working on is not.
    /// </para>
    /// <para>
    /// ⚠️ That third ingredient is why this is so easy to "disprove" with a microbenchmark. Creating
    /// and hard-deleting 200 <em>empty</em> databases back to back measures 19 ms at p50 with no
    /// degradation — which says nothing, because it is missing the ingredient that makes deletion
    /// expensive.
    /// </para>
    /// <para>
    /// <c>RavenTestDriver</c>'s own <c>AfterDispose</c> handler sends
    /// <c>DeleteDatabasesOperation(name, hardDelete: true)</c> with no
    /// <c>timeToWaitForConfirmation</c>, and server-side
    /// <c>AdminDatabasesHandler.WaitForDeletionToComplete</c> resolves that to a <b>hard-coded</b>
    /// <c>TimeSpan.FromSeconds(15)</c> — it does <em>not</em> consult
    /// <c>Cluster.OperationTimeoutInSec</c>, so no server configuration can change it. Sending the
    /// operation ourselves first is the only way to set it. The driver's delete then runs anyway and
    /// throws <see cref="DatabaseDoesNotExistException"/>, which its handler explicitly swallows.
    /// </para>
    /// <para>
    /// ⚠️ <b>Approaches already measured and rejected — do not re-propose:</b> skipping the delete
    /// entirely (17% slower overall; the undeleted databases cost more than the deletes saved);
    /// backgrounding <c>Dispose()</c> in a <c>Task.Run</c> (breaks the suite on an idle machine, 89-147
    /// unrelated failures varying per run, because <c>Dispose</c> does more than delete and racing it
    /// against fixture disposal is not safe); serialising deletes behind a <c>SemaphoreSlim</c>
    /// (teardown 16-19 s → 35-47 s; a client-side queue cannot speed up the server's single apply
    /// loop); and catching the timeout rather than preventing it.
    /// </para>
    /// <para>
    /// ⚠️ <b>Also measured and rejected (M8, 2026-10-01): skipping the driver's second delete.</b>
    /// That delete is most of what a dispose costs (103 of 114 ms on average): our zero-wait delete is
    /// answered with <c>TimeoutException: … didn't get an index notification for N</c>, which means the
    /// delete is in the Raft log but not yet applied, so the driver's delete then finds the database
    /// still being torn down and waits for it. Recognising that answer as success and removing the
    /// store from the driver's private <c>_documentStores</c> registry cut dispose to 16 ms — and
    /// changed nothing in wall time (Spark.Tests 196/186 s against 199/183/167 s without it;
    /// CodeCoverage.Tests 209/200 s against 194/152 s). On a saturated CPU the server still does the
    /// unload; the wait was only backpressure, and without it unloads pile up concurrently.
    /// </para>
    /// <para>
    /// The database is disposed by the base driver, after the services: <see cref="RavenSparkTestDatabase"/> disposes
    /// its store, and the zero-wait delete runs inside <c>Dispose()</c>, subscribed by
    /// <see cref="RavenDatabaseDeletion.DeleteOnDispose"/>. A case that never read the store disposes nothing.
    /// </para>
    /// </remarks>
    public override Task DisposeAsync() => base.DisposeAsync();

    /// <summary>
    /// Writes documents through a raw RavenDB session and returns only once RavenDB has indexed them: the deterministic
    /// way to set up a test that then queries.
    /// <para>
    /// This asks the <em>server</em> to hold the write until the indexes covering this transaction have caught up
    /// (<c>WaitForIndexesAfterSaveChanges</c>), which beats saving and then polling every index in the database: it
    /// waits only on the indexes this write touched; it has no sampling window in which a concurrent writer's document
    /// is still unindexed; and the guarantee rides on the write, so the next query someone adds cannot forget it.
    /// </para>
    /// <para>
    /// <c>throwOnTimeout</c> is deliberately on. The default is to swallow the timeout and hand back a write that may
    /// not be queryable yet, precisely the silent staleness this exists to remove.
    /// </para>
    /// <para>
    /// Use <see cref="RavenIndexingExtensions.WaitForIndexingAsync"/> instead when no single session owns the write:
    /// Smuggler imports, and documents written by a background worker or by the code under test.
    /// </para>
    /// </summary>
    /// <remarks>
    /// The neutral overload, on an <see cref="ISparkSession"/>, is the base driver's. A lambda that fits both binds to
    /// this one, because C# prefers the derived class's applicable overload.
    /// </remarks>
    /// <example>
    /// <code>
    /// await SeedAsync(session => session.StoreAsync(new Car { Plate = "ABC-123" }));
    /// // query immediately: no WaitForIndexing needed
    /// </code>
    /// </example>
    protected async Task SeedAsync(Func<IAsyncDocumentSession, Task> seed, TimeSpan? timeout = null)
    {
        ArgumentNullException.ThrowIfNull(seed);

        using var session = Store.OpenAsyncSession();
        session.Advanced.WaitForIndexesAfterSaveChanges(
            timeout ?? RavenIndexingExtensions.DefaultTimeout,
            throwOnTimeout: true);

        await seed(session);
        await session.SaveChangesAsync();
    }

    /// <summary>
    /// Imports JSON fixture files into <see cref="Store"/> through RavenDB's own client, and waits for indexes to settle.
    /// Relative paths resolve against <see cref="AppContext.BaseDirectory"/>, so fixtures copied to the test output
    /// (<c>&lt;Content Include="Data\**\*" /&gt;</c>) resolve naturally, e.g. <c>"Data/Seed/people.json"</c>.
    /// </summary>
    protected new Task SeedFromJsonAsync(params string[] relativeOrAbsolutePaths)
    {
        var resolved = relativeOrAbsolutePaths
            .Select(p => Path.IsPathRooted(p) ? p : Path.Combine(AppContext.BaseDirectory, p))
            .ToArray();
        return JsonFixtureImporter.ImportAsync(Store, resolved);
    }

    /// <summary>
    /// Deploys additional indexes at runtime (e.g. per test), waits for them to be registered and settled, and
    /// remembers them so later <see cref="WaitForIndexesAsync"/> calls keep checking they are there.
    /// </summary>
    protected async Task DeployIndexesAsync(params Assembly[] assemblies)
    {
        await RavenIndexHelper.DeployIndexesAsync(Store, assemblies);
        deployedIndexNames.AddRange(RavenIndexHelper.DeclaredIndexNames(assemblies));
    }
}

/// <summary>
/// The pinned RavenDB driver for a test with no model of its own: <see cref="RavenSparkTestDriver{TContext}"/> on an
/// <see cref="EmptySparkContext"/>.
/// </summary>
public abstract class RavenSparkTestDriver : RavenSparkTestDriver<EmptySparkContext>;

internal static class LicenseHelper
{
    private const string EnvVar = "RAVENDB_LICENSE";
    private const string LocalFileName = "raven-license.log";

    /// <summary>
    /// Resolves the licence from <c>RAVENDB_LICENSE</c> — accepting <b>either</b> the JSON itself or
    /// a path to a file containing it — and falls back to a repo-root <c>raven-license.log</c>.
    /// </summary>
    /// <remarks>
    /// ⚠️ The path form exists because setting the variable to a path is the obvious thing to do and
    /// used to fail in the worst possible way: the path string was handed to RavenDB *as the
    /// licence*, and a present-but-invalid licence makes the embedded server refuse to start. Every
    /// RavenDB test then failed at once, with an error about licensing rather than about the
    /// variable — so the cause looked like an expired licence rather than a mis-set path.
    /// <para>
    /// CI passes the JSON content directly (a GitHub secret cannot be a file on disk), so both forms
    /// have to work. They are told apart by asking the filesystem, not by parsing: a licence JSON is
    /// never a path that exists.
    /// </para>
    /// </remarks>
    public static string? LoadOrNull()
    {
        var fromEnv = Environment.GetEnvironmentVariable(EnvVar);
        if (!string.IsNullOrWhiteSpace(fromEnv))
        {
            var trimmed = fromEnv.Trim();

            // Guard the File.Exists call: a JSON licence contains characters that are illegal in a
            // path on Windows, and File.Exists is documented to return false rather than throw for
            // those — but only after a length check, so a long licence would still be fine. Keeping
            // this explicit means a future change cannot turn "looks like JSON" into an exception.
            if (!trimmed.StartsWith('{') && trimmed.Length <= 4096)
            {
                try
                {
                    if (File.Exists(trimmed))
                        return File.ReadAllText(trimmed);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
                {
                    // Fall through to treating the value as licence content — which will fail with
                    // RavenDB's own licence error, and that is the right error to surface for a
                    // value that is neither readable JSON nor a readable file.
                }
            }

            return fromEnv;
        }

        var fromFile = TryReadRepoRootLicense();
        return fromFile;
    }

    public static void EnsureAvailable()
    {
        if (LoadOrNull() is null)
        {
            throw new InvalidOperationException(
                $"RavenDB license not found. Set the '{EnvVar}' environment variable to the JSON " +
                $"license content, or place a '{LocalFileName}' file at the repository root. " +
                "See https://ravendb.net/buy for community/developer licenses.");
        }
    }

    private static string? TryReadRepoRootLicense()
    {
        var dir = AppContext.BaseDirectory;
        for (var i = 0; i < 8 && dir is not null; i++)
        {
            var candidate = Path.Combine(dir, LocalFileName);
            if (File.Exists(candidate))
            {
                try
                {
                    return File.ReadAllText(candidate);
                }
                catch
                {
                    return null;
                }
            }
            dir = Path.GetDirectoryName(dir);
        }
        return null;
    }
}

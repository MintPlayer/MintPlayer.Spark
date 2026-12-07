using MysticMind.PostgresEmbed;
using Npgsql;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// PostgreSQL as a test database (#536 D35). The server is <c>SPARK_TEST_POSTGRESQL</c>'s, a connection string to a
/// server, or else an embedded one: <c>MysticMind.PostgresEmbed</c> downloads zonky's PostgreSQL binaries once, runs
/// <c>initdb</c> and starts <c>postgres</c>, so a developer needs no Docker, as with RavenDB. The embedded server is the
/// named instance <see cref="EmbeddedInstance"/>, which keeps running and which later runs attach to.
/// Each test database is created on the server and dropped when disposed.
/// </summary>
public sealed class PostgreSqlSparkTestDatabaseProvider : ISparkTestDatabaseProvider
{
    /// <summary>The connection string to a server, without a database.</summary>
    public const string Variable = "SPARK_TEST_POSTGRESQL";

    /// <summary>The major version of the embedded server.</summary>
    public const string EmbeddedVersion = "18";

    /// <summary>
    /// The embedded server's instance, shared by every test run on the machine. Stop it with the <c>pgembed</c> CLI,
    /// or delete <c>%LOCALAPPDATA%\pgembed\instances\spark-tests</c> once no server runs from it.
    /// </summary>
    public const string EmbeddedInstance = "spark-tests";

    /// <summary>The class of this harness's advisory locks (<c>pg_advisory_lock(int, int)</c>): "SPKT".</summary>
    internal const int LockClass = 0x53504B54;

    /// <summary>
    /// This process's owner key: in the name of every database it creates (<see cref="RelationalSparkTestDatabase.NewName"/>),
    /// and held as a session advisory lock (<see cref="Claims"/>) for as long as the process lives.
    /// </summary>
    internal static readonly string Owner = ((uint)Random.Shared.NextInt64(1, uint.MaxValue)).ToString("x8");

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static string? server;

    /// <summary>The connections that hold <see cref="Owner"/>'s lock, one per server. Never closed: the lock ends with the process.</summary>
    private static readonly List<NpgsqlConnection> Claims = [];

    public string Name => "PostgreSql";

    public async Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken = default)
    {
        var serverConnectionString = await ServerAsync(cancellationToken);
        var name = RelationalSparkTestDatabase.NewName(Owner);
        var connectionString = new NpgsqlConnectionStringBuilder(serverConnectionString) { Database = name }.ConnectionString;
        return new RelationalSparkTestDatabase(
            Name, connectionString,
            (spark, cs) => spark.UsePostgreSql(o => o.ConnectionString = cs),
            ct => DropAsync(serverConnectionString, name, connectionString, ct),
            new PostgreSqlSchemaTemplates(serverConnectionString));
    }

    /// <summary>
    /// The connection string to the server, without a database: <see cref="Variable"/>'s, or the embedded instance's,
    /// started on first use. For a host that runs the app in a process of its own and creates its database itself.
    /// </summary>
    public static Task<string> ServerConnectionStringAsync(CancellationToken cancellationToken = default) => ServerAsync(cancellationToken);

    private static async Task<string> ServerAsync(CancellationToken cancellationToken)
    {
        if (server is { } known)
            return known;
        await Gate.WaitAsync(cancellationToken);
        try
        {
            if (server is null)
            {
                var located = await LocateAsync(cancellationToken);
                await ClaimAsync(located, cancellationToken);
                await SweepAsync(located, cancellationToken);
                server = located;
            }
            return server;
        }
        finally
        {
            Gate.Release();
        }
    }

    private static async Task<string> LocateAsync(CancellationToken cancellationToken)
    {
        if (Environment.GetEnvironmentVariable(Variable) is { Length: > 0 } configured)
            return configured;
        SparkTestServer.RequireOnCi(Variable, "PostgreSQL", "an embedded PostgreSQL server");

        // One named instance per machine, kept running and attached to by every later run, as a local development
        // database is. Measured 2026-11-25: an ephemeral server per test process (the default) left its nine
        // postgres.exe processes running after the test host exited, and wrote its instance into the test's bin folder.
        // The named instance lives in the shared cache (%LOCALAPPDATA%\pgembed, or PGEMBED_CACHE_DIR), so a run adds
        // nothing to the machine but the databases it drops again.
        var embedded = new PgServer(new PgServerOptions
        {
            PgVersion = EmbeddedVersion,
            InstanceName = EmbeddedInstance,
            AttachIfRunning = true,
            KeepRunningAfterExit = true,
        });
        await embedded.StartAsync(cancellationToken);
        return embedded.ConnectionString;
    }

    /// <summary>Takes <see cref="Owner"/>'s lock on a connection of its own, which stays open until the process ends.</summary>
    private static async Task ClaimAsync(string serverConnectionString, CancellationToken cancellationToken)
    {
        var connection = new NpgsqlConnection(Admin(serverConnectionString));
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT pg_advisory_lock(@class, @owner)";
        command.Parameters.AddWithValue("class", LockClass);
        command.Parameters.AddWithValue("owner", OwnerKey(Owner));
        await command.ExecuteNonQueryAsync(cancellationToken);
        Claims.Add(connection);
    }

    /// <summary>
    /// Drops the databases test processes left behind (#777): a run that was stopped or killed drops nothing, and a
    /// template is dropped only when its process exits, which VSTest's test host does not always live to finish. A
    /// database whose name carries an owner is dropped when that owner's lock is free, so its process is gone, whatever
    /// its age. One without an owner, named before owners were, is dropped when no session uses it.
    /// </summary>
    internal static async Task SweepAsync(string serverConnectionString, CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(Admin(serverConnectionString));
        await connection.OpenAsync(cancellationToken);
        var names = new List<string>();
        await using (var list = connection.CreateCommand())
        {
            list.CommandText = """
                SELECT d.datname, EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname)
                FROM pg_database d
                WHERE d.datname LIKE 'spark\_t\_%' AND NOT d.datistemplate
                """;
            await using var reader = await list.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                if (RelationalSparkTestDatabase.TryParse(reader.GetString(0), out var owner) && owner != Owner && (owner is not null || !reader.GetBoolean(1)))
                    names.Add(reader.GetString(0));
        }

        var gone = new Dictionary<string, bool>(StringComparer.Ordinal);
        try
        {
            foreach (var name in names)
            {
                RelationalSparkTestDatabase.TryParse(name, out var owner);
                if (owner is not null)
                {
                    // Taken, the lock stays this session's until the sweep ends, so a sweep beside it skips the owner.
                    if (!gone.TryGetValue(owner, out var free))
                        gone[owner] = free = await TryLockAsync(connection, owner, cancellationToken);
                    if (!free)
                        continue;
                }
                try
                {
                    await using var drop = connection.CreateCommand();
                    drop.CommandText = $"DROP DATABASE IF EXISTS \"{RelationalSparkTestDatabase.Checked(name)}\" WITH (FORCE)";
                    await drop.ExecuteNonQueryAsync(cancellationToken);
                }
                catch (PostgresException)
                {
                    // Best effort: another sweep, or the database's own process, may be dropping it.
                }
            }
        }
        finally
        {
            await using var unlock = connection.CreateCommand();
            unlock.CommandText = "SELECT pg_advisory_unlock_all()";
            await unlock.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }

    private static async Task<bool> TryLockAsync(NpgsqlConnection connection, string owner, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT pg_try_advisory_lock(@class, @owner)";
        command.Parameters.AddWithValue("class", LockClass);
        command.Parameters.AddWithValue("owner", OwnerKey(owner));
        return (bool)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    /// <summary>The owner's eight hex digits as the lock's second key.</summary>
    internal static int OwnerKey(string owner) => unchecked((int)uint.Parse(owner, System.Globalization.NumberStyles.HexNumber, System.Globalization.CultureInfo.InvariantCulture));

    private static string Admin(string serverConnectionString)
        => new NpgsqlConnectionStringBuilder(serverConnectionString) { Database = "postgres", Pooling = false }.ConnectionString;

    private static async Task DropAsync(string serverConnectionString, string name, string connectionString, CancellationToken cancellationToken)
    {
        var quoted = "\"" + RelationalSparkTestDatabase.Checked(name) + "\"";
        using (var pooled = new NpgsqlConnection(connectionString))
            NpgsqlConnection.ClearPool(pooled);

        await using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(serverConnectionString) { Database = "postgres" }.ConnectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = $"DROP DATABASE IF EXISTS {quoted} WITH (FORCE)";
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}

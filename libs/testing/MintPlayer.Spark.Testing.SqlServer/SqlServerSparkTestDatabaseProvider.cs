using Microsoft.Data.SqlClient;
using Testcontainers.MsSql;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// SQL Server as a test database (#536 D35). Microsoft does not redistribute the engine, so the server is, in order:
/// <list type="number">
///   <item><c>SPARK_TEST_SQLSERVER</c>, a connection string to a server (a local instance, or CI's service container);</item>
///   <item>LocalDB (<c>(localdb)\MSSQLLocalDB</c>) on Windows, when it answers;</item>
///   <item>a Testcontainers SQL Server container (needs Docker), started once per process.</item>
/// </list>
/// Each test database is restored from its model's template (<see cref="SqlServerSchemaTemplates"/>) and dropped when
/// disposed.
/// </summary>
public sealed class SqlServerSparkTestDatabaseProvider : ISparkTestDatabaseProvider
{
    /// <summary>The connection string to a server, without a database.</summary>
    public const string Variable = "SPARK_TEST_SQLSERVER";

    /// <summary>The container image of the last resort.</summary>
    public const string ContainerImage = "mcr.microsoft.com/mssql/server:2022-CU21-ubuntu-22.04";

    private const string LocalDb = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true;Connect Timeout=30";

    /// <summary>
    /// This process's owner key: in the name of every database and template backup it creates
    /// (<see cref="RelationalSparkTestDatabase.NewName"/>), and held as a session application lock (<see cref="Claims"/>)
    /// for as long as the process lives, as PostgreSQL's provider holds an advisory lock.
    /// </summary>
    internal static readonly string Owner = ((uint)Random.Shared.NextInt64(1, uint.MaxValue)).ToString("x8");

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static string? server;

    /// <summary>The connections that hold <see cref="Owner"/>'s lock, one per server. Never closed: the lock ends with the process.</summary>
    private static readonly List<SqlConnection> Claims = [];

    public string Name => "SqlServer";

    public async Task<ISparkTestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken = default)
    {
        var serverConnectionString = await ServerAsync(cancellationToken);
        var name = RelationalSparkTestDatabase.NewName(Owner);
        var connectionString = new SqlConnectionStringBuilder(serverConnectionString) { InitialCatalog = name }.ConnectionString;
        return new RelationalSparkTestDatabase(
            Name, connectionString,
            (spark, cs) => spark.UseSqlServer(o => o.ConnectionString = cs),
            ct => DropAsync(serverConnectionString, name, connectionString, ct),
            new SqlServerSchemaTemplates(serverConnectionString));
    }

    /// <summary>
    /// The connection string to the server, without a database: <see cref="Variable"/>'s, LocalDB's or the container's,
    /// located on first use. For a host that runs the app in a process of its own and creates its database itself.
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
        SparkTestServer.RequireOnCi(Variable, "SQL Server", "LocalDB, or a SQL Server container,");

        if (OperatingSystem.IsWindows() && await AnswersAsync(LocalDb, cancellationToken))
            return LocalDb;

        var container = new MsSqlBuilder(ContainerImage).Build();
        await container.StartAsync(cancellationToken);
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            try { container.DisposeAsync().AsTask().GetAwaiter().GetResult(); }
            catch { /* Best effort: Testcontainers' reaper removes it too. */ }
        };
        return new SqlConnectionStringBuilder(container.GetConnectionString()) { TrustServerCertificate = true }.ConnectionString;
    }

    private static async Task<bool> AnswersAsync(string connectionString, CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = new SqlConnection(connectionString);
            await connection.OpenAsync(cancellationToken);
            return true;
        }
        catch (SqlException)
        {
            return false;
        }
    }

    /// <summary>
    /// Takes <see cref="Owner"/>'s application lock in <c>master</c> on a connection of its own, which stays open until
    /// the process ends.
    /// </summary>
    private static async Task ClaimAsync(string serverConnectionString, CancellationToken cancellationToken)
    {
        var connection = new SqlConnection(Master(serverConnectionString));
        await connection.OpenAsync(cancellationToken);
        if (!await TryLockAsync(connection, Owner, wait: true, cancellationToken))
            throw new InvalidOperationException($"Could not take the test harness's lock for owner {Owner}.");
        Claims.Add(connection);
    }

    /// <summary>
    /// Drops the databases test processes left behind (#777), and the backup beside each template among them: a run that
    /// was stopped or killed drops nothing, and a template goes only when its process exits, which VSTest's test host does
    /// not always live to finish. A database whose name carries an owner goes when that owner's lock is free, so its
    /// process is gone, whatever its age. One without an owner, named before owners were, goes when no session uses it.
    /// </summary>
    internal static async Task SweepAsync(string serverConnectionString, CancellationToken cancellationToken)
    {
        await using var connection = new SqlConnection(Master(serverConnectionString));
        await connection.OpenAsync(cancellationToken);

        var databases = new List<(string Name, string? Folder)>();
        await using (var list = connection.CreateCommand())
        {
            list.CommandText = """
                SELECT d.name,
                    CASE WHEN EXISTS (SELECT 1 FROM sys.dm_exec_sessions s WHERE s.database_id = d.database_id) THEN 1 ELSE 0 END,
                    (SELECT f.physical_name FROM sys.master_files f WHERE f.database_id = d.database_id AND f.file_id = 1)
                FROM sys.databases d
                WHERE d.name LIKE 'spark[_]t[_]%'
                """;
            await using var reader = await list.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                if (RelationalSparkTestDatabase.TryParse(reader.GetString(0), out var owner) && owner != Owner && (owner is not null || reader.GetInt32(1) == 0))
                    databases.Add((reader.GetString(0), reader.IsDBNull(2) ? null : FolderOf(reader.GetString(2))));
        }

        // Taken, a lock stays this session's until the sweep's connection closes, so a sweep beside it skips the owner.
        var gone = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var (name, folder) in databases)
        {
            RelationalSparkTestDatabase.TryParse(name, out var owner);
            if (owner is not null)
            {
                if (!gone.TryGetValue(owner, out var free))
                    gone[owner] = free = await TryLockAsync(connection, owner, wait: false, cancellationToken);
                if (!free)
                    continue;
            }
            try
            {
                await using var drop = connection.CreateCommand();
                drop.CommandText = DropScript(name);
                drop.Parameters.AddWithValue("@name", name);
                await drop.ExecuteNonQueryAsync(cancellationToken);
            }
            catch (SqlException)
            {
                // Best effort: another sweep, or the database's own process, may be dropping it.
            }
            // A template's backup, beside its files; a test database has none.
            if (folder is not null)
                await DeleteBackupAsync(connection, BackupOf(folder, name), cancellationToken);
        }
    }

    /// <summary>A template's backup: in the folder of its database's files, under the database's name.</summary>
    internal static string BackupOf(string folder, string name) => folder + RelationalSparkTestDatabase.Checked(name) + ".bak";

    /// <summary>
    /// Drops a template this process built and deletes its backup. Best effort, at process exit: the server may already be
    /// gone, as on CI.
    /// </summary>
    internal static void Remove(string serverConnectionString, string name)
    {
        try
        {
            using var connection = new SqlConnection(Master(serverConnectionString));
            connection.Open();
            string? folder;
            using (var files = connection.CreateCommand())
            {
                files.CommandText = "SELECT physical_name FROM sys.master_files WHERE database_id = DB_ID(@name) AND file_id = 1";
                files.Parameters.AddWithValue("@name", name);
                folder = files.ExecuteScalar() is string physical ? FolderOf(physical) : null;
            }
            using (var drop = connection.CreateCommand())
            {
                drop.CommandText = DropScript(name);
                drop.Parameters.AddWithValue("@name", name);
                drop.ExecuteNonQuery();
            }
            if (folder is not null)
                DeleteBackupAsync(connection, BackupOf(folder, name), CancellationToken.None).GetAwaiter().GetResult();
        }
        catch (Exception ex) when (ex is SqlException or InvalidOperationException)
        {
        }
    }

    private static async Task<bool> TryLockAsync(SqlConnection connection, string owner, bool wait, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            DECLARE @result int;
            EXEC @result = sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Session', @LockTimeout = @timeout;
            SELECT @result;
            """;
        command.Parameters.AddWithValue("@resource", "spark_t_" + RelationalSparkTestDatabase.CheckedOwner(owner));
        command.Parameters.AddWithValue("@timeout", wait ? -1 : 0);
        // 0 and 1: granted; negative: taken by another session (or an error).
        return Convert.ToInt32(await command.ExecuteScalarAsync(cancellationToken)) >= 0;
    }

    /// <summary><c>master</c> on a connection of its own: no pool, so closing it ends its session and its locks.</summary>
    internal static string Master(string serverConnectionString)
        => new SqlConnectionStringBuilder(serverConnectionString) { InitialCatalog = "master", Pooling = false }.ConnectionString;

    /// <summary>The folder of a file the server names, with its separator: Windows' or Linux's, as the server writes it.</summary>
    internal static string FolderOf(string physicalName)
    {
        var cut = Math.Max(physicalName.LastIndexOf('\\'), physicalName.LastIndexOf('/'));
        return cut < 0 ? physicalName : physicalName[..(cut + 1)];
    }

    /// <summary>
    /// <c>xp_delete_file</c>, which deletes a file only when it is a backup, and answers an error for one that is missing.
    /// SQL Server on Linux has no system extended procedures; its usual server is a container, whose files go with it.
    /// On LocalDB the server runs as the developer and the file is on this machine, so a delete from here covers a server
    /// without the procedure.
    /// </summary>
    private static async Task DeleteBackupAsync(SqlConnection connection, string backup, CancellationToken cancellationToken)
    {
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "EXEC master.sys.xp_delete_file 0, @backup";
            command.Parameters.AddWithValue("@backup", backup);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
        catch (SqlException)
        {
        }
        try
        {
            if (Path.IsPathFullyQualified(backup) && File.Exists(backup))
                File.Delete(backup);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
        }
    }

    /// <summary>Drops the database <c>@name</c> names, when it exists, closing its sessions first.</summary>
    private static string DropScript(string name)
    {
        // The sessions are killed first: SINGLE_USER WITH ROLLBACK IMMEDIATE takes 3 s for a sleeping session (LocalDB,
        // 3.03 s in 4 of 4; killed first, 16 ms). EF Core's connections are such sessions, since EF Core names its
        // application in the connection string, which puts them in a pool the ClearPool beforehand does not clear. That
        // was 3 s of every case, and the SQL Server legs ran past their bound (#777, run 47726688819). SINGLE_USER still
        // takes a session that came in after the kills, or every session where KILL is not permitted. Only user sessions
        // are killed: KILL refuses a system one, and in the TRY that error skipped every KILL after it.
        var quoted = "[" + RelationalSparkTestDatabase.Checked(name) + "]";
        return $"""
            IF DB_ID(@name) IS NOT NULL
            BEGIN
                DECLARE @kill nvarchar(max) = N'';
                SELECT @kill += N'KILL ' + CAST(session_id AS nvarchar(10)) + N'; '
                FROM sys.dm_exec_sessions WHERE database_id = DB_ID(@name) AND session_id <> @@SPID AND is_user_process = 1;
                BEGIN TRY
                    EXEC (@kill);
                END TRY
                BEGIN CATCH
                END CATCH
                ALTER DATABASE {quoted} SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
                DROP DATABASE {quoted};
            END
            """;
    }

    /// <summary>SQL Server's error for a <c>DROP DATABASE</c> while a session uses the database.</summary>
    private const int DatabaseInUse = 3702;

    /// <summary>How often <see cref="DropAsync"/> runs its script before it gives up on a database still in use.</summary>
    internal const int DropAttempts = 5;

    /// <summary>
    /// Drops the database. <c>SINGLE_USER</c>, set from <c>master</c>, leaves the database's one session free: a login that
    /// waited for the <c>ALTER</c> comes in right after it, before the <c>DROP</c>, which then fails as in use (3702; twice
    /// in about 2,500 drops on CI, #777 run 47779108244). The script then runs again and kills that session too. Each time,
    /// the sessions in the database are read first, so a drop that still fails names them.
    /// </summary>
    internal static async Task DropAsync(string serverConnectionString, string name, string connectionString, CancellationToken cancellationToken)
    {
        using (var pooled = new SqlConnection(connectionString))
            SqlConnection.ClearPool(pooled);

        await using var connection = new SqlConnection(new SqlConnectionStringBuilder(serverConnectionString) { InitialCatalog = "master" }.ConnectionString);
        await connection.OpenAsync(cancellationToken);
        var inUse = new List<string>();
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await using var command = connection.CreateCommand();
                command.CommandText = DropScript(name);
                command.Parameters.AddWithValue("@name", name);
                await command.ExecuteNonQueryAsync(cancellationToken);
                return;
            }
            catch (SqlException ex) when (ex.Number == DatabaseInUse)
            {
                inUse.AddRange(await SessionsAsync(connection, name, cancellationToken));
                if (attempt == DropAttempts)
                    throw new InvalidOperationException(
                        $"""Database "{name}" was still in use after {DropAttempts} drops. Its sessions: {string.Join("; ", inUse)}.""", ex);
            }
        }
    }

    /// <summary>The sessions in the database: who they are, and the statement each ran last.</summary>
    private static async Task<List<string>> SessionsAsync(SqlConnection connection, string name, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT s.session_id, s.is_user_process, ISNULL(s.program_name, N''), ISNULL(s.host_process_id, 0), s.status,
                LEFT(REPLACE(REPLACE(ISNULL(t.text, N''), CHAR(10), N' '), CHAR(13), N' '), 200)
            FROM sys.dm_exec_sessions s
            LEFT JOIN sys.dm_exec_connections c ON c.session_id = s.session_id
            OUTER APPLY sys.dm_exec_sql_text(c.most_recent_sql_handle) t
            WHERE s.database_id = DB_ID(@name) AND s.session_id <> @@SPID
            """;
        command.Parameters.AddWithValue("@name", name);
        var sessions = new List<string>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
            sessions.Add($"session {reader.GetInt16(0)} ({(reader.GetBoolean(1) ? "user" : "system")}, {reader.GetString(2)}, process {reader.GetInt32(3)}, {reader.GetString(4)}): {reader.GetString(5)}");
        return sessions;
    }
}

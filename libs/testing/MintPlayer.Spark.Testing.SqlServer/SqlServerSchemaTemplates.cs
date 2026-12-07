using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using MintPlayer.Spark.Relational.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// SQL Server's schema templates (#777 D5): one backup of a built schema per model and process, and every later test
/// database of that model is a <c>RESTORE</c> of it.
/// </summary>
/// <remarks>
/// <para>
/// SQL Server has no <c>CREATE DATABASE … TEMPLATE</c>. Measured on LocalDB (2026-12-07) with an 80-table schema: creating
/// the database and its schema cost 3.2 s per case, a restore of a backup 0.44 s, and four restores side by side 177 ms
/// each. <c>DBCC CLONEDATABASE</c> cost 1.3 s. On CI, Spark.Tests' cases cost about 1 s each this way, against 0.25 s on
/// PostgreSQL's templates, and two jobs did not finish them in 20 minutes.
/// </para>
/// <list type="bullet">
/// <item>The key is a hash of the model's create script, so two contexts with the same tables share a template.</item>
/// <item>The template database stays beside its backup, which is in the server's data folder under the database's name
/// with <c>.bak</c>: the database is the record of the file, since listing the folder is no option (LocalDB's is the
/// developer's home folder, and <c>sys.dm_os_enumerate_filesystem</c> timed out on it after 30 s). Both are named as a
/// test database is (<see cref="RelationalSparkTestDatabase.NewName"/>), so they go when the process exits, and otherwise
/// with the next process's sweep (<see cref="SqlServerSparkTestDatabaseProvider.SweepAsync"/>).</item>
/// <item>Restores run side by side: each reads the backup, and none writes it. So do the builds of different models; a
/// model's cases that ask while it builds wait for that one build.</item>
/// <item>The views, expiry and live updates are still readied on the restored database, by
/// <c>SparkStoreStartup.PrepareAsync</c>: the template holds the tables only, as PostgreSQL's does.</item>
/// </list>
/// </remarks>
internal sealed class SqlServerSchemaTemplates : IRelationalSchemaTemplates
{
    private static readonly Dictionary<string, Task<Template>> Templates = new(StringComparer.Ordinal);
    private static readonly List<(string Server, string Name)> Built = [];
    private static int exitHooked;

    private readonly string serverConnectionString;

    public SqlServerSchemaTemplates(string serverConnectionString) => this.serverConnectionString = serverConnectionString;

    public async Task<IRelationalModel?> CreateFromTemplateAsync(
        RelationalSparkStore store,
        Func<RelationalSparkStore, CancellationToken, Task<IRelationalModel>> build,
        CancellationToken cancellationToken)
    {
        string key;
        await using (var context = store.NewContext())
            key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(serverConnectionString + "\n" + context.Database.GenerateCreateScript())));
        var target = new SqlConnectionStringBuilder(store.ConnectionString).InitialCatalog;
        if (string.IsNullOrEmpty(target))
            throw new InvalidOperationException("The test database's connection string names no database.");

        // One build per model, and the models' builds side by side: a process-wide gate held across a build made every
        // class's first case wait for every other class's build. Spark.Tests has a model per class or so, and its SQL
        // Server jobs ran past their 20-minute bound that way (#777, run 47726688819; on LocalDB two classes took 137 s
        // in a row against 77 s side by side on PostgreSQL). The build runs on no caller's token, since others share it.
        Task<Template> building;
        lock (Templates)
        {
            if (!Templates.TryGetValue(key, out building!))
                Templates[key] = building = BuildOnceAsync(key, store, build);
        }
        var template = await building.WaitAsync(cancellationToken);
        return await RestoreAsync(template, RelationalSparkTestDatabase.Checked(target), cancellationToken) ? template.Model : null;
    }

    /// <summary>Builds a model's template; a failed build is forgotten, so the model's next database tries again.</summary>
    private async Task<Template> BuildOnceAsync(string key, RelationalSparkStore store, Func<RelationalSparkStore, CancellationToken, Task<IRelationalModel>> build)
    {
        try
        {
            return await BuildAsync(store, build, CancellationToken.None);
        }
        catch
        {
            lock (Templates)
                Templates.Remove(key);
            throw;
        }
    }

    private async Task<Template> BuildAsync(
        RelationalSparkStore store,
        Func<RelationalSparkStore, CancellationToken, Task<IRelationalModel>> build,
        CancellationToken cancellationToken)
    {
        // Owned as the test databases are, so a sweep tells whether the process that wrote the backup is still running.
        var name = RelationalSparkTestDatabase.NewName(SqlServerSparkTestDatabaseProvider.Owner);
        var connectionString = new SqlConnectionStringBuilder(serverConnectionString) { InitialCatalog = name }.ConnectionString;
        HookExit();
        lock (Built)
            Built.Add((serverConnectionString, name));
        var model = await build(new RelationalSparkStore(store.Setup, connectionString), cancellationToken);
        using (var pooled = new SqlConnection(connectionString))
            SqlConnection.ClearPool(pooled);

        await using var connection = new SqlConnection(SqlServerSparkTestDatabaseProvider.Master(serverConnectionString));
        await connection.OpenAsync(cancellationToken);

        // The template's files: their logical names, which a restore moves, and the folder the server keeps them in.
        var files = new List<(string Logical, bool Log)>();
        string? folder = null;
        await using (var list = connection.CreateCommand())
        {
            list.CommandText = "SELECT name, type, physical_name FROM sys.master_files WHERE database_id = DB_ID(@name) ORDER BY file_id";
            list.Parameters.AddWithValue("@name", name);
            await using var reader = await list.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                files.Add((reader.GetString(0), reader.GetByte(1) == 1));
                folder ??= SqlServerSparkTestDatabaseProvider.FolderOf(reader.GetString(2));
            }
        }
        if (files.Count == 0 || folder is null)
            throw new InvalidOperationException($"SQL Server lists no files of the template database {name}.");

        var backup = SqlServerSparkTestDatabaseProvider.BackupOf(folder, name);
        await using (var command = connection.CreateCommand())
        {
            command.CommandText = "BACKUP DATABASE @name TO DISK = @backup WITH INIT, COPY_ONLY";
            command.CommandTimeout = 300;
            command.Parameters.AddWithValue("@name", name);
            command.Parameters.AddWithValue("@backup", backup);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
        return new Template(backup, folder, files, model);
    }

    /// <returns><see langword="false"/> when the test database already exists, so it was not restored.</returns>
    private async Task<bool> RestoreAsync(Template template, string target, CancellationToken cancellationToken)
    {
        await using var connection = new SqlConnection(SqlServerSparkTestDatabaseProvider.Master(serverConnectionString));
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandTimeout = 300;
        // Every name is a parameter: RESTORE takes its database, backup and files as variables.
        var moves = new List<string>();
        for (var i = 0; i < template.Files.Count; i++)
        {
            var (logical, log) = template.Files[i];
            moves.Add($"MOVE @logical{i} TO @physical{i}");
            command.Parameters.AddWithValue($"@logical{i}", logical);
            command.Parameters.AddWithValue($"@physical{i}", $"{template.Folder}{target}_{i}{(log ? ".ldf" : ".mdf")}");
        }
        command.CommandText = $"""
            IF DB_ID(@target) IS NOT NULL
                SELECT 0;
            ELSE
            BEGIN
                RESTORE DATABASE @target FROM DISK = @backup WITH {string.Join(", ", moves)};
                SELECT 1;
            END
            """;
        command.Parameters.AddWithValue("@target", target);
        command.Parameters.AddWithValue("@backup", template.Backup);
        return Convert.ToInt32(await command.ExecuteScalarAsync(cancellationToken)) == 1;
    }

    private static void HookExit()
    {
        if (Interlocked.Exchange(ref exitHooked, 1) == 0)
            AppDomain.CurrentDomain.ProcessExit += (_, _) => DeleteAll();
    }

    /// <summary>
    /// Drops every template this process built, with its backup. Best effort: the process is ending, and the next
    /// process's sweep takes what is left.
    /// </summary>
    private static void DeleteAll()
    {
        (string Server, string Name)[] built;
        lock (Built)
            built = [.. Built];
        foreach (var (server, name) in built)
            SqlServerSparkTestDatabaseProvider.Remove(server, name);
    }

    private sealed record Template(string Backup, string Folder, IReadOnlyList<(string Logical, bool Log)> Files, IRelationalModel Model);
}

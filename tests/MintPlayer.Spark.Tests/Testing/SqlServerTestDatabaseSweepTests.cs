using System.Reflection;
using Microsoft.Data.SqlClient;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// #777: a SQL Server test database outlives a test process that was stopped or killed, and so does a template's backup
/// (<c>SqlServerSchemaTemplates</c>), which is deleted only at process exit. The first use of a server sweeps them: one
/// whose owner holds no application lock any more belongs to a process that is gone.
/// </summary>
/// <remarks>
/// The sweep is internal, and this assembly sees PostgreSQL's package's internals, whose shared
/// <c>RelationalSparkTestDatabase</c> SQL Server's package compiles too: granting both would make that name ambiguous
/// here. So the sweep is reached by reflection, and the names are spelled out.
/// </remarks>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class SqlServerTestDatabaseSweepTests
{
    [SkippableFact]
    public async Task A_database_and_a_backup_whose_process_is_gone_are_removed_and_a_running_ones_are_kept()
    {
        Skip.IfNot(
            string.Equals(Environment.GetEnvironmentVariable(SparkCiTestDatabaseProvider.Variable)?.Trim(), "SqlServer", StringComparison.OrdinalIgnoreCase),
            "The sweep is SQL Server's.");
        var server = await SqlServerSparkTestDatabaseProvider.ServerConnectionStringAsync();
        var goneOwner = NewOwner();
        var runningOwner = NewOwner();
        var gone = NewName(goneOwner);
        var running = NewName(runningOwner);
        var master = new SqlConnectionStringBuilder(server) { InitialCatalog = "master", Pooling = false }.ConnectionString;

        await using var connection = new SqlConnection(master);
        await connection.OpenAsync();
        await ExecuteAsync(connection, $"CREATE DATABASE [{gone}]");
        await ExecuteAsync(connection, $"CREATE DATABASE [{running}]");
        // Each a template, with its backup beside its files, as SqlServerSchemaTemplates leaves one.
        var file = await ScalarAsync(connection, $"SELECT physical_name FROM sys.master_files WHERE database_id = DB_ID(N'{gone}') AND file_id = 1");
        var folder = file[..(Math.Max(file.LastIndexOf('\\'), file.LastIndexOf('/')) + 1)];
        await ExecuteAsync(connection, $"BACKUP DATABASE [{gone}] TO DISK = N'{folder}{gone}.bak' WITH INIT, COPY_ONLY");
        await ExecuteAsync(connection, $"BACKUP DATABASE [{running}] TO DISK = N'{folder}{running}.bak' WITH INIT, COPY_ONLY");
        // The running owner's process: a session that holds its lock, as ClaimAsync's does.
        await using var runningProcess = new SqlConnection(master);
        await runningProcess.OpenAsync();
        await ExecuteAsync(runningProcess, $"EXEC sp_getapplock @Resource = N'spark_t_{runningOwner}', @LockMode = 'Exclusive', @LockOwner = 'Session'");
        try
        {
            var sweep = typeof(SqlServerSparkTestDatabaseProvider).GetMethod("SweepAsync", BindingFlags.NonPublic | BindingFlags.Static)!;
            await (Task)sweep.Invoke(null, [server, CancellationToken.None])!;

            var databases = await ListAsync(connection, "SELECT name FROM sys.databases");
            databases.Should().NotContain(gone);
            databases.Should().Contain(running);
            // The backups: deleted through xp_delete_file, which SQL Server on Linux does not offer (its system extended
            // procedures are unsupported there). Its usual server is a container, whose files go with it.
            (await BackupExistsAsync(connection, $"{folder}{running}.bak")).Should().BeTrue("the running owner's backup stays");
            if (await ScalarAsync(connection, "SELECT host_platform FROM sys.dm_os_host_info") == "Windows")
                (await BackupExistsAsync(connection, $"{folder}{gone}.bak")).Should().BeFalse("the gone owner's backup is deleted");
        }
        finally
        {
            foreach (var name in new[] { running, gone })
            {
                await ExecuteAsync(connection, $"IF DB_ID(N'{name}') IS NOT NULL BEGIN ALTER DATABASE [{name}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{name}]; END");
                try { await ExecuteAsync(connection, $"EXEC master.sys.xp_delete_file 0, N'{folder}{name}.bak'"); }
                catch (SqlException) { }
            }
        }
    }

    private static string NewOwner() => ((uint)Random.Shared.NextInt64(1, uint.MaxValue)).ToString("x8");

    /// <summary>A name <c>RelationalSparkTestDatabase.NewName</c> gives an owner's database.</summary>
    private static string NewName(string owner) => $"spark_t_{owner}_{Guid.NewGuid().ToString("N")[..12]}";

    private static async Task ExecuteAsync(SqlConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.CommandTimeout = 120;
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<string> ScalarAsync(SqlConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        return Convert.ToString(await command.ExecuteScalarAsync()) ?? "";
    }

    /// <summary>Whether the server can read a backup at <paramref name="path"/>: <c>RESTORE HEADERONLY</c> fails otherwise.</summary>
    private static async Task<bool> BackupExistsAsync(SqlConnection connection, string path)
    {
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "RESTORE HEADERONLY FROM DISK = @path";
            command.Parameters.AddWithValue("@path", path);
            await using var reader = await command.ExecuteReaderAsync();
            return await reader.ReadAsync();
        }
        catch (SqlException)
        {
            return false;
        }
    }

    private static async Task<List<string>> ListAsync(SqlConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        var names = new List<string>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
            names.Add(reader.GetString(0));
        return names;
    }
}

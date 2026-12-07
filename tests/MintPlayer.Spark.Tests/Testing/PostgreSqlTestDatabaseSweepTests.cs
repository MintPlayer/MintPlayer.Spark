using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests.Shared;
using Npgsql;

namespace MintPlayer.Spark.Tests.Testing;

/// <summary>
/// #777: a PostgreSQL test database outlives a test process that was stopped or killed, and a schema template outlives one
/// whose exit handler VSTest's test host cut short: 288 were left on a developer's server in six hours of runs. The first
/// use of a server sweeps them: a database whose owner holds no lock any more belongs to a process that is gone.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class PostgreSqlTestDatabaseSweepTests
{
    [SkippableFact]
    public async Task A_database_whose_process_is_gone_is_dropped_and_a_running_ones_is_kept()
    {
        Skip.IfNot(
            string.Equals(Environment.GetEnvironmentVariable(SparkCiTestDatabaseProvider.Variable)?.Trim(), "PostgreSql", StringComparison.OrdinalIgnoreCase),
            "The sweep is PostgreSQL's.");
        var server = await PostgreSqlSparkTestDatabaseProvider.ServerConnectionStringAsync();
        var goneOwner = NewOwner();
        var runningOwner = NewOwner();
        var gone = RelationalSparkTestDatabase.NewName(goneOwner);
        var running = RelationalSparkTestDatabase.NewName(runningOwner);
        var admin = new NpgsqlConnectionStringBuilder(server) { Database = "postgres", Pooling = false }.ConnectionString;

        await using var connection = new NpgsqlConnection(admin);
        await connection.OpenAsync();
        await ExecuteAsync(connection, $"CREATE DATABASE \"{RelationalSparkTestDatabase.Checked(gone)}\"");
        await ExecuteAsync(connection, $"CREATE DATABASE \"{RelationalSparkTestDatabase.Checked(running)}\"");
        // The running owner's process: a session that holds its lock, as ClaimAsync's does.
        await using var runningProcess = new NpgsqlConnection(admin);
        await runningProcess.OpenAsync();
        await ExecuteAsync(runningProcess, $"SELECT pg_advisory_lock({PostgreSqlSparkTestDatabaseProvider.LockClass}, {PostgreSqlSparkTestDatabaseProvider.OwnerKey(runningOwner)})");
        try
        {
            await PostgreSqlSparkTestDatabaseProvider.SweepAsync(server, CancellationToken.None);

            var left = await DatabasesAsync(connection);
            left.Should().NotContain(gone);
            left.Should().Contain(running);
        }
        finally
        {
            await ExecuteAsync(connection, $"DROP DATABASE IF EXISTS \"{RelationalSparkTestDatabase.Checked(running)}\" WITH (FORCE)");
            await ExecuteAsync(connection, $"DROP DATABASE IF EXISTS \"{RelationalSparkTestDatabase.Checked(gone)}\" WITH (FORCE)");
        }
    }

    private static string NewOwner() => ((uint)Random.Shared.NextInt64(1, uint.MaxValue)).ToString("x8");

    private static async Task ExecuteAsync(NpgsqlConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<List<string>> DatabasesAsync(NpgsqlConnection connection)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT datname FROM pg_database";
        var names = new List<string>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
            names.Add(reader.GetString(0));
        return names;
    }
}

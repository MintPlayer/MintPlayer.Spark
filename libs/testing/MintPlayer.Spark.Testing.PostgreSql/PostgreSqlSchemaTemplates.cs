using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using MintPlayer.Spark.Relational.Storage;
using Npgsql;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// PostgreSQL's schema templates (#777 D5, S3): one template database per model and process, and every later test
/// database of that model is a <c>CREATE DATABASE … TEMPLATE</c> copy of it.
/// </summary>
/// <remarks>
/// <para>
/// S3 measured a case at about 2 s on a local server, nearly all of it creating 79 tables and their views; a copy of a
/// built template took about 1 s. The views, expiry and live updates are still readied on the copy, by
/// <c>SparkStoreStartup.PrepareAsync</c>: the template holds the tables only.
/// </para>
/// <list type="bullet">
/// <item>The key is a hash of the model's create script, so two contexts with the same tables share a template.</item>
/// <item>PostgreSQL refuses to copy a database while another session uses it, so the template is built in a database
/// of its own that nothing else opens, its pool is cleared, and the copies of a process are made one at a time. Each
/// process has its own templates, so test assemblies running side by side never share one.</item>
/// <item>Templates are named as test databases are (<see cref="RelationalSparkTestDatabase.NewName"/>), so the same
/// check guards their <c>DROP</c>. They are dropped when the process exits, best effort.</item>
/// </list>
/// </remarks>
internal sealed class PostgreSqlSchemaTemplates : IRelationalSchemaTemplates
{
    /// <summary>PostgreSQL's <c>duplicate_database</c>: the test database was already created.</summary>
    private const string DuplicateDatabase = "42P04";

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly Dictionary<string, Template> Templates = new(StringComparer.Ordinal);
    private static readonly List<(string Server, string Name)> Built = [];
    private static int exitHooked;

    private readonly string serverConnectionString;

    public PostgreSqlSchemaTemplates(string serverConnectionString) => this.serverConnectionString = serverConnectionString;

    public async Task<IRelationalModel?> CreateFromTemplateAsync(
        RelationalSparkStore store,
        Func<RelationalSparkStore, CancellationToken, Task<IRelationalModel>> build,
        CancellationToken cancellationToken)
    {
        string key;
        await using (var context = store.NewContext())
            key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(serverConnectionString + "\n" + context.Database.GenerateCreateScript())));
        var target = new NpgsqlConnectionStringBuilder(store.ConnectionString).Database
            ?? throw new InvalidOperationException("The test database's connection string names no database.");

        await Gate.WaitAsync(cancellationToken);
        try
        {
            if (!Templates.TryGetValue(key, out var template))
            {
                template = await BuildAsync(store, build, cancellationToken);
                Templates[key] = template;
            }
            return await CopyAsync(template.Name, target, cancellationToken) ? template.Model : null;
        }
        finally
        {
            Gate.Release();
        }
    }

    private async Task<Template> BuildAsync(
        RelationalSparkStore store,
        Func<RelationalSparkStore, CancellationToken, Task<IRelationalModel>> build,
        CancellationToken cancellationToken)
    {
        // Owned as the test databases are: nothing stays connected to a template, so a sweep tells it is in use by its owner.
        var name = RelationalSparkTestDatabase.NewName(PostgreSqlSparkTestDatabaseProvider.Owner);
        var connectionString = ConnectionStringTo(name);
        HookExit();
        lock (Built)
            Built.Add((serverConnectionString, name));
        try
        {
            var model = await build(new RelationalSparkStore(store.Setup, connectionString), cancellationToken);
            return new Template(name, model);
        }
        finally
        {
            // Nothing may stay connected to a template: PostgreSQL refuses the copy otherwise.
            using var pooled = new NpgsqlConnection(connectionString);
            NpgsqlConnection.ClearPool(pooled);
        }
    }

    /// <returns><see langword="false"/> when the test database already exists, so it was not copied.</returns>
    private async Task<bool> CopyAsync(string template, string target, CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(ConnectionStringTo("postgres"));
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = $"CREATE DATABASE \"{RelationalSparkTestDatabase.Checked(target)}\" TEMPLATE \"{RelationalSparkTestDatabase.Checked(template)}\"";
        try
        {
            await command.ExecuteNonQueryAsync(cancellationToken);
            return true;
        }
        catch (PostgresException ex) when (ex.SqlState == DuplicateDatabase)
        {
            return false;
        }
    }

    private string ConnectionStringTo(string database)
        => new NpgsqlConnectionStringBuilder(serverConnectionString) { Database = database }.ConnectionString;

    private static void HookExit()
    {
        if (Interlocked.Exchange(ref exitHooked, 1) == 0)
            AppDomain.CurrentDomain.ProcessExit += (_, _) => DropAll();
    }

    /// <summary>Drops every template this process built. Best effort: the process is ending.</summary>
    private static void DropAll()
    {
        (string Server, string Name)[] built;
        lock (Built)
            built = [.. Built];
        foreach (var (server, name) in built)
        {
            try
            {
                using var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(server) { Database = "postgres" }.ConnectionString);
                connection.Open();
                using var command = connection.CreateCommand();
                command.CommandText = $"DROP DATABASE IF EXISTS \"{RelationalSparkTestDatabase.Checked(name)}\" WITH (FORCE)";
                command.ExecuteNonQuery();
            }
            catch (Exception ex) when (ex is NpgsqlException or InvalidOperationException)
            {
                // The server may already be gone, as on CI when the job ends.
            }
        }
    }

    private sealed record Template(string Name, IRelationalModel Model);
}

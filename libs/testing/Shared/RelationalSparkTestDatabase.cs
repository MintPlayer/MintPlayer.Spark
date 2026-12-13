using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Relational.Schema;
using MintPlayer.Spark.Relational.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// A relational test database (#536 D35), shared by <c>MintPlayer.Spark.Testing.SqlServer</c> and <c>.PostgreSql</c>
/// (linked source). A host on it creates its schema from the model instead of from migrations: the test has none. Each
/// later container on the same database adds what its model has that the database lacks, and takes nothing away (#777).
/// </summary>
internal sealed partial class RelationalSparkTestDatabase : ISparkTestDatabase
{
    private readonly Action<ISparkBuilder, string> useProvider;
    private readonly Func<CancellationToken, Task> drop;
    private readonly IRelationalSchemaTemplates? templates;
    private readonly SemaphoreSlim gate = new(1, 1);
    private IRelationalModel? applied;

    /// <summary>Every table an applied model created, schema-qualified as the model names it.</summary>
    private readonly HashSet<(string? Schema, string Name)> tables = [];

    /// <summary>Every column (<see cref="Column"/>), index (<see cref="Index"/>) and key or constraint (<see cref="Key"/>)
    /// an applied model created, by its table and its name.</summary>
    private readonly HashSet<(string? Schema, string Table, char Kind, string Name)> parts = [];

    private const char Column = 'c';
    private const char Index = 'i';
    private const char Key = 'k';

    /// <summary>Every view an applied model created, as the SQL generator delimits its name.</summary>
    private readonly HashSet<string> views = new(StringComparer.Ordinal);

    /// <summary>Every sequence an applied model created.</summary>
    private readonly HashSet<(string? Schema, string Name)> sequences = [];

    /// <param name="templates">Where a database may be copied from one already built (#777 D5); <see langword="null"/>
    /// to build every database's schema itself.</param>
    public RelationalSparkTestDatabase(
        string providerName,
        string connectionString,
        Action<ISparkBuilder, string> useProvider,
        Func<CancellationToken, Task> drop,
        IRelationalSchemaTemplates? templates = null)
    {
        ProviderName = providerName;
        ConnectionString = connectionString;
        this.useProvider = useProvider;
        this.drop = drop;
        this.templates = templates;
    }

    public string ProviderName { get; }

    /// <summary>This database's connection string.</summary>
    public string ConnectionString { get; }

    public void UseProvider(ISparkBuilder spark) => useProvider(spark, ConnectionString);

    public void ConfigureServices(IServiceCollection services)
    {
        services.RemoveAll<ISparkSchemaMigrator>();
        services.AddSingleton<ISparkSchemaMigrator>(sp => new ModelMigrator(this, sp.GetRequiredService<RelationalSparkStore>()));
    }

    public Task WaitForConsistencyAsync(IServiceProvider services, TimeSpan? timeout = null, CancellationToken cancellationToken = default)
        => Task.CompletedTask;

    public async ValueTask DisposeAsync()
    {
        await drop(CancellationToken.None);
        gate.Dispose();
    }

    /// <summary>
    /// The names this harness gives its databases, the only ones it splices into DROP DATABASE. With
    /// <paramref name="owner"/> (eight hex digits), the name says which test process made it, so a later process can tell
    /// a database whose process is gone (the providers' sweeps, #777).
    /// </summary>
    public static string NewName(string? owner = null)
        => "spark_t_" + (owner is null ? "" : CheckedOwner(owner) + "_") + Guid.NewGuid().ToString("N")[..12];

    /// <exception cref="ArgumentException">Not a name <see cref="NewName"/> gave.</exception>
    public static string Checked(string name)
        => NamePattern().IsMatch(name) ? name : throw new ArgumentException($"Not a test database name: {name}", nameof(name));

    /// <summary>
    /// Whether <paramref name="name"/> is one <see cref="NewName"/> gives, and its owner: eight hex digits, or
    /// <see langword="null"/> for a name without one.
    /// </summary>
    public static bool TryParse(string name, out string? owner)
    {
        var match = NamePattern().Match(name);
        owner = match.Success && match.Groups["owner"].Success ? match.Groups["owner"].Value : null;
        return match.Success;
    }

    /// <exception cref="ArgumentException">Not an owner key: eight lower-case hex digits.</exception>
    public static string CheckedOwner(string owner)
        => owner.Length == 8 && owner.All(char.IsAsciiHexDigitLower) ? owner : throw new ArgumentException($"Not an owner: {owner}", nameof(owner));

    [GeneratedRegex("^spark_t_(?:(?<owner>[0-9a-f]{8})_)?[0-9a-f]{12}$")]
    private static partial Regex NamePattern();

    private async Task ApplyAsync(RelationalSparkStore store, CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        try
        {
            // The first host's schema: copied from a template when the provider keeps them. A copy holds the template's
            // model, so the difference applied below is empty.
            if (applied is null && templates is not null)
            {
                applied = await templates.CreateFromTemplateAsync(store, BuildAsync, cancellationToken);
                if (applied is not null)
                {
                    await using var copied = store.NewContext();
                    Remember(applied, copied.GetService<ISqlGenerationHelper>());
                }
            }
            if (applied is null)
                await RelationalSchema.ApplyFrameworkAsync(store, cancellationToken);
            await using var app = store.NewContext();
            applied = await GrowAsync(app, applied, cancellationToken);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Brings the database from <paramref name="from"/>, the model applied last, to <paramref name="app"/>'s, without
    /// taking anything away.
    /// </summary>
    /// <remarks>
    /// The containers of one test take turns on its database in any order: the driver's is built on its first use, which
    /// may come after a host started (#777). A later container whose model lacks an earlier one's tables (a host's
    /// outbox, a driver's messaging) would drop them as a migration between the two models does, and the earlier
    /// container's next write found no table. So no drop is applied, and nothing an earlier model created is created
    /// again: the database ends up holding every model's tables, each with every model's columns, indexes and keys.
    /// </remarks>
    private async Task<IRelationalModel> GrowAsync(DbContext app, IRelationalModel? from, CancellationToken cancellationToken)
    {
        var model = app.GetService<IDesignTimeModel>().Model;
        var target = model.GetRelationalModel();
        // The template's own model, or an earlier container's: stores with the same model share one.
        if (ReferenceEquals(from, target))
            return target;
        var sql = app.GetService<ISqlGenerationHelper>();
        var operations = app.GetService<IMigrationsModelDiffer>().GetDifferences(from, target);

        // The tables an earlier model created that this difference creates again: their stamp trigger exists already.
        var existing = operations.OfType<CreateTableOperation>()
            .Where(create => tables.Contains((create.Schema, create.Name)))
            .Select(create => sql.DelimitIdentifier(create.Name, create.Schema))
            .ToList();
        var recreated = operations.OfType<SqlOperation>().Select(o => CreatedView(o.Sql)).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var dropped = new HashSet<string>(StringComparer.Ordinal);

        var kept = new List<MigrationOperation>();
        foreach (var operation in operations)
        {
            switch (operation)
            {
                // A table an earlier model created: only what that model's table lacks.
                case CreateTableOperation create when tables.Contains((create.Schema, create.Name)):
                    kept.AddRange(Missing(create));
                    break;
                case AddColumnOperation column when Has(column.Schema, column.Table, Column, column.Name):
                case CreateIndexOperation index when index.Table is { } indexed && Has(index.Schema, indexed, Index, index.Name):
                case AddPrimaryKeyOperation primaryKey when Has(primaryKey.Schema, primaryKey.Table, Key, primaryKey.Name):
                case AddUniqueConstraintOperation unique when Has(unique.Schema, unique.Table, Key, unique.Name):
                case AddForeignKeyOperation foreignKey when Has(foreignKey.Schema, foreignKey.Table, Key, foreignKey.Name):
                case AddCheckConstraintOperation check when Has(check.Schema, check.Table, Key, check.Name):
                case CreateSequenceOperation sequence when sequences.Contains((sequence.Schema, sequence.Name)):
                    break;
                // Our differ's own formats (SparkMigrationsModelDiffer.WithViews, WithStampTriggers).
                case SqlOperation dropView when DroppedView(dropView.Sql) is { } view:
                    if (recreated.Contains(view) && dropped.Add(view))
                        kept.Add(dropView);
                    break;
                case SqlOperation createView when CreatedView(createView.Sql) is { } view:
                    if (!views.Contains(view) || dropped.Contains(view))
                        kept.Add(createView);
                    break;
                case SqlOperation trigger when existing.Any(name => trigger.Sql.Contains($" ON {name} ", StringComparison.Ordinal)):
                    break;
                default:
                    if (!operation.GetType().Name.StartsWith("Drop", StringComparison.Ordinal))
                        kept.Add(operation);
                    break;
            }
        }

        if (kept.Count > 0)
        {
            var commands = app.GetService<IMigrationsSqlGenerator>().Generate(kept, model);
            await app.GetService<IMigrationCommandExecutor>().ExecuteNonQueryAsync(commands, app.GetService<IRelationalConnection>(), cancellationToken);
        }
        Remember(target, sql);
        return target;
    }

    /// <summary>What <paramref name="create"/>'s table has that the table an earlier model created lacks.</summary>
    private IEnumerable<MigrationOperation> Missing(CreateTableOperation create)
    {
        foreach (var column in create.Columns.Where(c => !Has(create.Schema, create.Name, Column, c.Name)))
        {
            column.Schema = create.Schema;
            column.Table = create.Name;
            yield return column;
        }
        foreach (var unique in create.UniqueConstraints.Where(u => !Has(create.Schema, create.Name, Key, u.Name)))
            yield return unique;
        foreach (var check in create.CheckConstraints.Where(c => !Has(create.Schema, create.Name, Key, c.Name)))
            yield return check;
        foreach (var foreignKey in create.ForeignKeys.Where(f => !Has(create.Schema, create.Name, Key, f.Name)))
            yield return foreignKey;
    }

    private bool Has(string? schema, string table, char kind, string name) => parts.Contains((schema, table, kind, name));

    private void Remember(IRelationalModel model, ISqlGenerationHelper sql)
    {
        foreach (var table in model.Tables)
        {
            tables.Add((table.Schema, table.Name));
            foreach (var column in table.Columns)
                parts.Add((table.Schema, table.Name, Column, column.Name));
            foreach (var index in table.Indexes)
                parts.Add((table.Schema, table.Name, Index, index.Name));
            // The primary key is one of the unique constraints.
            foreach (var unique in table.UniqueConstraints)
                parts.Add((table.Schema, table.Name, Key, unique.Name));
            foreach (var foreignKey in table.ForeignKeyConstraints)
                parts.Add((table.Schema, table.Name, Key, foreignKey.Name));
            foreach (var check in table.CheckConstraints)
                if (check.Name is { } name)
                    parts.Add((table.Schema, table.Name, Key, name));
        }
        foreach (var view in model.Views)
            views.Add(sql.DelimitIdentifier(view.Name, view.Schema));
        foreach (var sequence in model.Model.GetSequences())
            sequences.Add((sequence.Schema, sequence.Name));
    }

    /// <summary>The view a <c>DROP VIEW {name};</c> operation drops.</summary>
    private static string? DroppedView(string sql)
        => sql.StartsWith("DROP VIEW ", StringComparison.Ordinal) ? sql["DROP VIEW ".Length..].TrimEnd(';') : null;

    /// <summary>The view a <c>CREATE VIEW {name} AS</c> operation creates (SQL Server wraps it in <c>EXEC</c>).</summary>
    private static string? CreatedView(string sql)
    {
        const string create = "CREATE VIEW ";
        var start = sql.IndexOf(create, StringComparison.Ordinal);
        if (start < 0 || start > "EXEC(N'".Length)
            return null;
        start += create.Length;
        var end = sql.IndexOf(" AS", start, StringComparison.Ordinal);
        return end < 0 ? null : sql[start..end];
    }

    /// <summary>A whole schema on <paramref name="store"/>'s database, created when missing: the framework's, then the model's.</summary>
    private static async Task<IRelationalModel> BuildAsync(RelationalSparkStore store, CancellationToken cancellationToken)
    {
        await RelationalSchema.ApplyFrameworkAsync(store, cancellationToken);
        await using var app = store.NewContext();
        return await RelationalSchema.ApplyModelDifferencesAsync(app, null, cancellationToken);
    }

    /// <summary>The host's startup migration: the model's schema, as <c>RelationalSchema.CreateFromModelAsync</c> builds it.</summary>
    private sealed class ModelMigrator(RelationalSparkTestDatabase database, RelationalSparkStore store) : ISparkSchemaMigrator
    {
        public Task<IReadOnlyList<string>> GetPendingMigrationsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IReadOnlyList<string>>([]);

        public Task ApplyAsync(CancellationToken cancellationToken = default) => database.ApplyAsync(store, cancellationToken);

        public Task WriteScriptAsync(TextWriter output, string? fromMigration, string? toMigration, CancellationToken cancellationToken = default)
            => throw new NotSupportedException("A test database is built from the model; it has no migrations to script.");
    }
}

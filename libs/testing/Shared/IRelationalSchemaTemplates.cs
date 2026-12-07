using Microsoft.EntityFrameworkCore.Metadata;
using MintPlayer.Spark.Relational.Storage;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Copies a test database's schema from a template instead of building it (#777 D5, S3): PostgreSQL's
/// <c>CREATE DATABASE … TEMPLATE</c>, and SQL Server's <c>RESTORE</c> of a backup of the built schema.
/// </summary>
internal interface IRelationalSchemaTemplates
{
    /// <summary>
    /// Creates <paramref name="store"/>'s database as a copy of the template for its model, building the template with
    /// <paramref name="build"/> first when the process has none yet.
    /// </summary>
    /// <returns>The model the copy holds, or <see langword="null"/> when no copy was made (the database already
    /// existed): the caller then builds the schema itself.</returns>
    Task<IRelationalModel?> CreateFromTemplateAsync(
        RelationalSparkStore store,
        Func<RelationalSparkStore, CancellationToken, Task<IRelationalModel>> build,
        CancellationToken cancellationToken);
}

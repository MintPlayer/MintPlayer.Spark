using System.Linq.Expressions;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;

namespace SparkNs.Indexes;

/// <summary>
/// The view SparkItem's queries run on, with <see cref="VSparkItemOverview"/> describing its rows.
/// </summary>
/// <remarks>
/// <para>
/// A view runs on every store: RavenDB deploys it as a static index of its name, SQL Server and PostgreSQL get a SQL
/// view (the next migration creates it), and the in-memory store computes it. <c>[DefaultIndex(typeof(SparkItem))]</c>
/// makes it the view SparkItem's queries use, and its row is then SparkItem's grid: every row property is a column, and
/// an attribute the row lacks shows on the detail page only. A query sorted by an attribute the row lacks fails
/// <c>--spark-verify-model</c>.
/// </para>
/// <para>
/// The Map projects <c>Name</c>, the property <c>dotnet new spark-entity</c> starts an entity with; project the
/// columns the grid should show. The search box finds a word anywhere in the row's text columns, on every store. Then
/// run <c>dotnet run -- --spark-synchronize-model</c>.
/// </para>
/// </remarks>
[DefaultIndex(typeof(SparkItem))]
public sealed class SparkPluralName_Overview : SparkView<VSparkItemOverview>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VSparkItemOverview>>> Map => s =>
        from item in s.Set<SparkItem>()
        select new VSparkItemOverview
        {
            Id = s.IdOf(item),
            Name = item.Name,
        };
}

/// <summary>A row of <see cref="SparkPluralName_Overview"/>: SparkItem's grid columns.</summary>
public class VSparkItemOverview
{
    public string? Id { get; set; }

    /// <summary>The name it is listed and found by.</summary>
    public string Name { get; set; } = string.Empty;
}

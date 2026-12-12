using System.Linq.Expressions;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark;

/// <summary>
/// An app's predicate over an entity, applied to a view's rows (#756 M8i).
/// </summary>
/// <remarks>
/// A view's rows carry the entity's members by name (a <c>[GenerateIndex]</c> row type does by construction), so a rule
/// written once over the entity, such as who may see a repository, filters the rows too. The predicate is rebound member by
/// member, as row security rebinds a rule onto an index projection (<see cref="RowFilterExpressions"/>): one parameter,
/// no invocation, so every store translates it.
/// </remarks>
public static class SparkRowFilters
{
    /// <summary><paramref name="filter"/> on <typeparamref name="TRow"/>, member for member.</summary>
    /// <exception cref="ArgumentException">The filter reads a member <typeparamref name="TRow"/> lacks, or one of another type.</exception>
    public static Expression<Func<TRow, bool>> ForRows<TRow>(this LambdaExpression filter)
        => RowFilterExpressions.Rebind(filter, typeof(TRow)) as Expression<Func<TRow, bool>>
            ?? throw new ArgumentException(
                $"The filter over {filter.Parameters[0].Type.Name} reads a member {typeof(TRow).Name} does not have, or has with another type.",
                nameof(filter));
}

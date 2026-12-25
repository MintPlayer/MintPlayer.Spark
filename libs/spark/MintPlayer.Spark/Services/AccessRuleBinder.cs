using System.Linq.Expressions;
using System.Reflection;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Turns an access rule <c>(row, scope) => bool</c> and one caller's scope into the filter <c>row => bool</c> (#912, D4).
/// </summary>
/// <remarks>
/// <para>
/// Every part that reads the scope alone becomes a constant, and <c>true || x</c> and <c>false &amp;&amp; x</c> fold away, so the
/// database gets a query about the row and nothing else.
/// </para>
/// <para>
/// <b>A null read from the scope is unknown, as in SQL, and unknown denies.</b> The filter is "the rule is certainly true",
/// built with De Morgan's laws, because plain <c>false</c> is not enough: <c>!(…)</c> would turn it into <c>true</c>, and
/// <c>row.CreatedBy == me.UserId</c> would give an anonymous visitor every row without a creator. A literal
/// <c>row.DeletedOn == null</c> keeps its meaning, because that null does not come from the scope.
/// </para>
/// </remarks>
internal static class AccessRuleBinder
{
    private static readonly ConstantExpression True = Expression.Constant(true);
    private static readonly ConstantExpression False = Expression.Constant(false);

    /// <summary>The filter for this caller. Its body is a constant when the answer does not depend on the row.</summary>
    /// <param name="rule">A lambda of two parameters, the row and the scope, that returns a bool.</param>
    /// <param name="scope">The caller's scope. Null (nobody the application knows) denies every row.</param>
    public static LambdaExpression Bind(LambdaExpression rule, object? scope)
    {
        ArgumentNullException.ThrowIfNull(rule);
        var (row, scopeParameter) = (rule.Parameters[0], rule.Parameters[1]);
        var body = scope is null
            ? False
            : Certainly(new SpanContainsRewriter().Visit(rule.Body)!, wanted: true, scopeParameter, scope);
        return Expression.Lambda(RowFilterExpressions.PredicateType(row.Type), body, row);
    }

    /// <summary>An expression that is true exactly when <paramref name="node"/> certainly has the value <paramref name="wanted"/>.</summary>
    private static Expression Certainly(Expression node, bool wanted, ParameterExpression scopeParameter, object scope)
    {
        switch (node)
        {
            case UnaryExpression { NodeType: ExpressionType.Not } not when not.Type == typeof(bool):
                return Certainly(not.Operand, !wanted, scopeParameter, scope);

            case BinaryExpression { NodeType: ExpressionType.AndAlso or ExpressionType.OrElse } binary when binary.Type == typeof(bool):
                var left = Certainly(binary.Left, wanted, scopeParameter, scope);
                var right = Certainly(binary.Right, wanted, scopeParameter, scope);
                // De Morgan: "a && b" is certainly false when one of the two is.
                return (binary.NodeType == ExpressionType.AndAlso) == wanted ? And(left, right) : Or(left, right);

            case ConditionalExpression conditional when conditional.Type == typeof(bool):
                return Or(
                    And(Certainly(conditional.Test, true, scopeParameter, scope), Certainly(conditional.IfTrue, wanted, scopeParameter, scope)),
                    And(Certainly(conditional.Test, false, scopeParameter, scope), Certainly(conditional.IfFalse, wanted, scopeParameter, scope)));
        }

        var folder = new ScopeFolder(scopeParameter, scope);
        var folded = folder.Visit(node)!;
        if (folder.ReadNull)
            return False;
        if (folded is ConstantExpression { Value: bool value })
            return value == wanted ? True : False;
        return wanted ? folded : Expression.Not(folded);
    }

    private static Expression And(Expression left, Expression right)
        => left == False || right == False ? False
            : left == True ? right
            : right == True ? left
            : Expression.AndAlso(left, right);

    private static Expression Or(Expression left, Expression right)
        => left == True || right == True ? True
            : left == False ? right
            : right == False ? left
            : Expression.OrElse(left, right);

    /// <summary>Replaces each largest part that depends on the scope alone by its value.</summary>
    private sealed class ScopeFolder(ParameterExpression scopeParameter, object scope) : ExpressionVisitor
    {
        /// <summary>Whether a replaced part was null.</summary>
        public bool ReadNull { get; private set; }

        public override Expression? Visit(Expression? node)
        {
            if (node is null or LambdaExpression or ConstantExpression || !ReadsScopeAlone(node))
                return base.Visit(node);

            object? value;
            try
            {
                value = Expression.Lambda(node, scopeParameter).Compile(preferInterpretation: true).DynamicInvoke(scope);
            }
            // A member of a null (me.UserId!.ToUpper()), a null collection, or the value of an empty nullable: unknown too.
            catch (TargetInvocationException thrown)
                when (thrown.InnerException is NullReferenceException or ArgumentNullException or InvalidOperationException)
            {
                value = null;
            }

            ReadNull |= value is null;
            return value is null ? Expression.Default(node.Type) : Expression.Constant(value, node.Type);
        }

        private bool ReadsScopeAlone(Expression node)
        {
            var finder = new ParameterFinder();
            finder.Visit(node);
            return finder.Found.Count == 1 && finder.Found.Contains(scopeParameter);
        }
    }

    private sealed class ParameterFinder : ExpressionVisitor
    {
        public HashSet<ParameterExpression> Found { get; } = [];

        protected override Expression VisitParameter(ParameterExpression node)
        {
            Found.Add(node);
            return node;
        }
    }

    /// <summary>
    /// Since C# 14, <c>array.Contains(x)</c> binds to <c>MemoryExtensions.Contains(ReadOnlySpan)</c>. A span cannot be a
    /// constant, so the call goes back to <see cref="Enumerable.Contains{TSource}(IEnumerable{TSource}, TSource)"/>.
    /// </summary>
    private sealed class SpanContainsRewriter : ExpressionVisitor
    {
        protected override Expression VisitMethodCall(MethodCallExpression node)
        {
            if (node.Method.DeclaringType == typeof(MemoryExtensions)
                && node.Method.Name == nameof(MemoryExtensions.Contains)
                && node.Arguments[0] is MethodCallExpression { Method.Name: "op_Implicit", Arguments: [var array] }
                && (node.Arguments.Count == 2 || node.Arguments[2] is ConstantExpression { Value: null }))
            {
                return Expression.Call(
                    typeof(Enumerable), nameof(Enumerable.Contains), [node.Method.GetGenericArguments()[0]],
                    Visit(array)!, Visit(node.Arguments[1])!);
            }

            return base.VisitMethodCall(node);
        }
    }
}

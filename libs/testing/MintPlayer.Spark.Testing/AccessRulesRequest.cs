using System.Linq.Expressions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// An access rules class with its own services: what its rules answer for the caller that those services know (#912, D12).
/// Unlike <see cref="AccessRulesEvaluator"/> it resolves the scopes itself, so it covers a type with rules over several
/// scopes, and it runs each <c>Check</c>.
/// </summary>
/// <remarks>A scope is resolved again on every call. A rule with a <c>VisibleWith</c> needs a host, and throws.</remarks>
public sealed class AccessRulesRequest
{
    private readonly SparkAccessRules rules;
    private readonly AccessRulesBuilder declared;

    internal AccessRulesRequest(SparkAccessRules rules)
    {
        this.rules = rules;
        declared = rules.Declare();
    }

    /// <summary>
    /// The filter that a query over <typeparamref name="TRow"/> gets, or null when the caller reaches every row. The body is
    /// the constant <c>false</c> when they reach none.
    /// </summary>
    public async Task<Expression<Func<TRow, bool>>?> FilterAsync<TRow>(string action)
    {
        var filters = new List<(LambdaExpression, string)>();
        foreach (var rule in RulesFor(typeof(TRow)))
        {
            if (rule.VisibleWith.Count > 0)
                throw new NotSupportedException($"The access rule '{rule.Name}' asks about other rows, so it needs a test with a host.");
            if (rule.Predicates.Count == 0)
                continue;
            if (rule.For(action) is { } expression)
                filters.Add((AccessRuleBinder.Bind(expression.Lambda, await ScopeAsync(rule, typeof(TRow), action)), rule.Name));
            else if (rule.DecidesWho)
                filters.Add(((Expression<Func<TRow, bool>>)(_ => false), rule.Name));
        }
        return (Expression<Func<TRow, bool>>?)RowFilterExpressions.Combine(typeof(TRow), filters);
    }

    /// <summary>Whether the caller may do <paramref name="action"/> to the row, by every rule and check of this class.</summary>
    public async Task<bool> AllowsAsync<TRow>(TRow row, string action) where TRow : class
    {
        if (await FilterAsync<TRow>(action) is { } filter && !filter.Compile()(row))
            return false;
        foreach (var check in RulesFor(typeof(TRow)).SelectMany(rule => rule.Checks))
        {
            if ((await check.Invoke(rules, [row], Context(typeof(TRow), action), CancellationToken.None)).Count == 0)
                return false;
        }
        return true;
    }

    /// <summary>The attributes of the row that are hidden from the caller.</summary>
    public async Task<IReadOnlyCollection<string>> HiddenAsync<TRow>(TRow row, string action = "Read") where TRow : class
    {
        var hidden = new List<string>();
        foreach (var rule in RulesFor(typeof(TRow)))
        {
            foreach (var hide in rule.Hidden.Where(hide => hide.On.Count == 0 || hide.On.Contains(action, StringComparer.OrdinalIgnoreCase)))
            {
                var shown = AccessRuleBinder.Bind(hide.Unless.Lambda, await ScopeAsync(rule, typeof(TRow), action)).Compile();
                if (!(bool)shown.DynamicInvoke(row)!)
                    hidden.AddRange(hide.Attributes);
            }
        }
        return [.. hidden.Distinct()];
    }

    private List<AccessRuleDeclaration> RulesFor(Type row)
    {
        var matching = declared.Rules.Where(rule => rule.RowType.IsAssignableFrom(row)).ToList();
        if (matching.Count == 0 && declared.Exemptions.All(exemption => exemption.Type != row))
            throw new InvalidOperationException($"{declared.Owner.Name} declares nothing for {row.Name}.");
        return matching;
    }

    private async Task<object?> ScopeAsync(AccessRuleDeclaration rule, Type row, string action)
    {
        if (rule.ScopeType == typeof(NoAccessScope))
            return NoAccessScope.Instance;
        var scope = declared.Scopes.Single(scope => scope.ScopeType == rule.ScopeType);
        return await scope.Resolve(rules, Context(row, action), CancellationToken.None);
    }

    private static AccessScopeContext Context(Type row, string action) => new() { EntityType = row, Action = action };
}

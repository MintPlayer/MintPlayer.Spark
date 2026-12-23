using System.Linq.Expressions;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Services;

/// <summary>
/// The declared access rules for one request (#912): resolves scopes, binds rules to them, and runs the parts that no filter
/// can say. Only <see cref="RowSecurity"/> asks it.
/// </summary>
/// <remarks>
/// The number of database requests never depends on the number of rows (D18): a scope is resolved once, and
/// <c>VisibleWith</c> and <c>Check</c> get all rows at once.
/// </remarks>
internal interface IAccessRuleRuntime
{
    /// <summary>The rules for a type that take part for this caller.</summary>
    IReadOnlyList<AccessRuleDeclaration> RulesFor(Type entityType, bool systemContext);

    /// <summary>The filters, one per rule that has something to say about the action.</summary>
    Task<IReadOnlyList<(LambdaExpression Filter, string Source)>> GetFiltersAsync(AccessScopeContext context);

    /// <summary>The rows that also pass every <c>VisibleWith</c> and <c>Check</c>, in their own order.</summary>
    Task<IReadOnlyList<object>> RefineAsync(IRowSecurity rowSecurity, IReadOnlyList<object> rows, AccessScopeContext context);

    /// <summary>The attributes that are hidden from this caller on this row.</summary>
    Task<IReadOnlyCollection<string>> GetHiddenAsync(object row, AccessScopeContext context);

    void Reset();
}

[Register(typeof(IAccessRuleRuntime), ServiceLifetime.Scoped)]
internal sealed partial class AccessRuleRuntime : IAccessRuleRuntime
{
    [Inject] private readonly IAccessRuleCatalog catalog;
    [Inject] private readonly IServiceProvider services;

    private readonly Dictionary<(AccessScopeDeclaration Scope, Type? EntityType, string? Action, SparkDeletedFilter? Deleted), Task<object?>> scopes = [];
    private readonly Dictionary<(AccessExpression Rule, Type? EntityType, string? Action, SparkDeletedFilter? Deleted), Delegate> hideRules = [];
    private readonly Dictionary<(Type Target, string Id), bool> readable = new(ReadableKey.Instance);

    public IReadOnlyList<AccessRuleDeclaration> RulesFor(Type entityType, bool systemContext)
    {
        var rules = catalog.For(entityType);
        return systemContext ? [.. rules.Where(rule => rule.AlsoForTheSystem)] : rules;
    }

    public void Reset()
    {
        scopes.Clear();
        hideRules.Clear();
        readable.Clear();
    }

    public async Task<IReadOnlyList<(LambdaExpression Filter, string Source)>> GetFiltersAsync(AccessScopeContext context)
    {
        var filters = new List<(LambdaExpression, string)>();
        foreach (var rule in RulesFor(context.EntityType, context.IsSystemContext))
        {
            if (rule.Predicates.Count == 0)
                continue;

            var source = $"{rule.Owner.Name} '{rule.Name}'";
            if (rule.For(context.Action) is { } expression)
            {
                filters.Add((AccessRuleBinder.Bind(expression.Lambda, await ScopeAsync(rule, context)), source));
            }
            else if (rule.DecidesWho)
            {
                // Startup refuses a granted write that no rule covers, so this only answers a caller without the right.
                var row = Expression.Parameter(rule.RowType, "row");
                filters.Add((Expression.Lambda(RowFilterExpressions.PredicateType(rule.RowType), Expression.Constant(false), row), source));
            }
        }
        return filters;
    }

    public async Task<IReadOnlyList<object>> RefineAsync(IRowSecurity rowSecurity, IReadOnlyList<object> rows, AccessScopeContext context)
    {
        foreach (var rule in RulesFor(context.EntityType, context.IsSystemContext))
        {
            foreach (var reference in rule.VisibleWith)
            {
                if (rows.Count == 0) return rows;
                rows = await WithReadableReferenceAsync(rowSecurity, rows, reference);
            }

            foreach (var check in rule.Checks)
            {
                if (rows.Count == 0) return rows;
                var instance = (SparkAccessRules)services.GetRequiredService(check.Rules);
                var kept = new HashSet<object>(await check.Invoke(instance, rows, context, CancellationToken.None), ReferenceEqualityComparer.Instance);
                rows = [.. rows.Where(kept.Contains)];
            }
        }
        return rows;
    }

    public async Task<IReadOnlyCollection<string>> GetHiddenAsync(object row, AccessScopeContext context)
    {
        HashSet<string>? hidden = null;
        foreach (var rule in RulesFor(context.EntityType, context.IsSystemContext))
        {
            foreach (var hide in rule.Hidden)
            {
                if (hide.On.Count > 0 && !hide.On.Contains(context.Action, StringComparer.OrdinalIgnoreCase))
                    continue;

                var scope = catalog.ScopeOf(rule);
                var key = (hide.Unless, scope.PerTarget ? context.EntityType : null, scope.PerTarget ? context.Action : null,
                    scope.PerTarget ? context.Deleted : (SparkDeletedFilter?)null);
                if (!hideRules.TryGetValue(key, out var shown))
                    hideRules[key] = shown = AccessRuleBinder.Bind(hide.Unless.Lambda, await ScopeAsync(rule, context)).Compile();
                if (!(bool)shown.DynamicInvoke(row)!)
                    (hidden ??= []).UnionWith(hide.Attributes);
            }
        }
        return hidden is null ? [] : hidden;
    }

    private Task<object?> ScopeAsync(AccessRuleDeclaration rule, AccessScopeContext context)
    {
        var scope = catalog.ScopeOf(rule);
        var key = (scope, scope.PerTarget ? context.EntityType : null, scope.PerTarget ? context.Action : null,
            scope.PerTarget ? context.Deleted : (SparkDeletedFilter?)null);
        if (!scopes.TryGetValue(key, out var value))
        {
            var instance = (SparkAccessRules)services.GetRequiredService(scope.Rules);
            scopes[key] = value = scope.Resolve(instance, context, CancellationToken.None).AsTask();
        }
        return value;
    }

    private async Task<IReadOnlyList<object>> WithReadableReferenceAsync(
        IRowSecurity rowSecurity, IReadOnlyList<object> rows, AccessExpression reference)
    {
        var target = AccessRuleCatalog.TargetOf(reference)
            ?? throw new InvalidOperationException($"VisibleWith({reference.Text}) is no property with [Reference].");
        var idOf = CompiledReferences.GetValue(reference, static r => r.Lambda.Compile());
        var ids = rows.Select(row => IdOf(idOf.DynamicInvoke(row))).ToList();

        var unknown = ids.OfType<string>().Where(id => !readable.ContainsKey((target, id))).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (unknown.Count > 0)
        {
            var definition = services.GetRequiredService<IModelLoader>().GetEntityTypeByClrType(target.FullName ?? target.Name);
            var mayRead = definition is not null
                && await services.GetRequiredService<IPermissionService>().IsAllowedAsync("Read", definition.Name);
            var found = mayRead
                ? await rowSecurity.WhichMayReadAsync(services.GetRequiredService<ISparkSession>(), target, unknown)
                : null;
            foreach (var id in unknown)
                readable[(target, id)] = found?.Contains(id) == true;
        }

        return [.. rows.Where((_, index) => ids[index] is { } id && readable[(target, id)])];
    }

    private static string? IdOf(object? value)
    {
        var id = value is ISparkId typed ? (typed.IsEmpty ? null : typed.Value) : value?.ToString();
        return string.IsNullOrEmpty(id) ? null : id;
    }

    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<AccessExpression, Delegate> CompiledReferences = [];

    private sealed class ReadableKey : IEqualityComparer<(Type Target, string Id)>
    {
        public static readonly ReadableKey Instance = new();

        public bool Equals((Type Target, string Id) x, (Type Target, string Id) y)
            => x.Target == y.Target && StringComparer.OrdinalIgnoreCase.Equals(x.Id, y.Id);

        public int GetHashCode((Type Target, string Id) key)
            => HashCode.Combine(key.Target, StringComparer.OrdinalIgnoreCase.GetHashCode(key.Id));
    }
}

using System.Linq.Expressions;
using System.Security.Claims;

namespace MintPlayer.Spark.Abstractions.Authorization;

/// <summary>
/// The one place where an application, or a library for its own types, says which rows a caller may reach (#912).
/// <c>security.json</c> decides about types and attributes, this class about rows.
/// </summary>
/// <remarks>
/// <see cref="Configure"/> runs once, at startup. Scopes and checks run on a fresh instance per request, so a derived class may
/// inject scoped services with <c>[Inject]</c>.
/// </remarks>
public abstract class SparkAccessRules
{
    /// <summary>Declares a rule or an exemption for every type.</summary>
    protected abstract void Configure(AccessRulesBuilder rules);

    internal AccessRulesBuilder Declare()
    {
        var builder = new AccessRulesBuilder(GetType());
        Configure(builder);
        return builder;
    }
}

/// <summary>What a scope is resolved for, or a check is asked about.</summary>
public sealed class AccessScopeContext
{
    /// <summary>The entity type of the rows.</summary>
    public required Type EntityType { get; init; }

    /// <summary><c>Query</c>, <c>Read</c>, <c>New</c>, <c>Edit</c>, <c>Delete</c>, or the name of a custom action.</summary>
    public required string Action { get; init; }

    /// <summary>Which deleted rows the request asks for.</summary>
    public SparkDeletedFilter Deleted { get; init; }

    /// <summary>Whether the rows are a list on another object's page.</summary>
    public bool IsSubQuery { get; init; }

    /// <summary>Whether background work asks, and no person.</summary>
    public bool IsSystemContext { get; init; }

    /// <summary>The caller, when there is a request.</summary>
    public ClaimsPrincipal? User { get; init; }
}

/// <summary>An expression with the text it was written as, which the security baseline shows.</summary>
internal sealed record AccessExpression(LambdaExpression Lambda, string Text);

internal sealed record AccessHiddenAttributes(IReadOnlyList<string> Attributes, AccessExpression Unless, IReadOnlyList<string> On);

internal sealed record AccessCheck(
    Type Rules,
    string Reason,
    Func<SparkAccessRules, IReadOnlyList<object>, AccessScopeContext, CancellationToken, ValueTask<IReadOnlyCollection<object>>> Invoke);

internal sealed record AccessScopeDeclaration(
    Type Rules,
    Type ScopeType,
    bool PerTarget,
    Func<SparkAccessRules, AccessScopeContext, CancellationToken, ValueTask<object?>> Resolve);

internal sealed record AccessExemption(Type Type, string Reason);

/// <summary>One declared rule. Filled by <see cref="AccessRuleBuilder{TRow, TScope}"/> and read-only after startup.</summary>
internal sealed class AccessRuleDeclaration(Type owner, string name, Type rowType, Type scopeType)
{
    public const string ReadKey = "Read";
    public const string QueryKey = "Query";
    public const string WriteKey = "Write";
    public const string NewKey = "New";
    public const string EditKey = "Edit";
    public const string DeleteKey = "Delete";

    public Type Owner { get; } = owner;

    public string Name { get; } = name;

    public Type RowType { get; } = rowType;

    public Type ScopeType { get; } = scopeType;

    public Dictionary<string, AccessExpression> Predicates { get; } = new(StringComparer.OrdinalIgnoreCase);

    public List<AccessHiddenAttributes> Hidden { get; } = [];

    public List<AccessExpression> VisibleWith { get; } = [];

    public List<AccessCheck> Checks { get; } = [];

    public bool WriteAsRead { get; set; }

    public bool AlsoForTheSystem { get; set; }

    public bool DecidesWho { get; set; } = true;

    /// <summary>
    /// The predicate for an action, or null when this rule says nothing about it. Startup refuses a granted write that no rule
    /// covers, so null never means "forgotten" at run time.
    /// </summary>
    public AccessExpression? For(string action)
    {
        if (string.Equals(action, ReadKey, StringComparison.OrdinalIgnoreCase))
            return Predicates.GetValueOrDefault(ReadKey);
        if (string.Equals(action, QueryKey, StringComparison.OrdinalIgnoreCase))
            return Predicates.GetValueOrDefault(QueryKey) ?? Predicates.GetValueOrDefault(ReadKey);
        // A restore and a revert edit the stored row, and a purge deletes it, unless the rule names them.
        var verb = action switch
        {
            "Restore" or "Revert" => EditKey,
            "Purge" => DeleteKey,
            _ => action,
        };
        return Predicates.GetValueOrDefault(action)
            ?? Predicates.GetValueOrDefault(verb)
            ?? Predicates.GetValueOrDefault(WriteKey)
            ?? (WriteAsRead ? Predicates.GetValueOrDefault(ReadKey) : null);
    }
}

using System.Runtime.CompilerServices;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Testing;

/// <summary>
/// Asks an access rules class about one row, without a database or a host (#912, D12): this row, this scope, this action,
/// allowed or not. Null handling and rule fallback are those of a request.
/// </summary>
/// <remarks>
/// It answers for the predicates and the hidden attributes of <b>this</b> class. <c>VisibleWith</c> and <c>Check</c> need other
/// rows, and a library's rules are in the library's class, so a rule that has either throws instead of guessing.
/// </remarks>
/// <example><code>
/// var rules = AccessRulesEvaluator.Of&lt;MercatorAccessRules&gt;();
/// rules.Allows(new Drawing { CreatedBy = "users/bob" }, new Viewer("users/alice", false), "Edit").Should().BeFalse();
/// </code></example>
public sealed class AccessRulesEvaluator
{
    private readonly AccessRulesBuilder declared;

    private AccessRulesEvaluator(AccessRulesBuilder declared) => this.declared = declared;

    /// <summary>Reads the declarations of <typeparamref name="TRules"/>. Its injected services are never used.</summary>
    public static AccessRulesEvaluator Of<TRules>() where TRules : SparkAccessRules
        // Declaring uses no service, so the class is made without its constructor and needs none registered.
        => new(((SparkAccessRules)RuntimeHelpers.GetUninitializedObject(typeof(TRules))).Declare());

    /// <summary>The rules of one instance with its own services, for the caller that those services know.</summary>
    public static AccessRulesRequest For(SparkAccessRules rules)
    {
        ArgumentNullException.ThrowIfNull(rules);
        return new(rules);
    }

    /// <summary>Whether every rule for the row lets a caller with this scope do <paramref name="action"/>.</summary>
    /// <param name="row">The row.</param>
    /// <param name="scope">What the class's scope would answer for the caller. Null stands for no scope, which denies.</param>
    /// <param name="action"><c>Query</c>, <c>Read</c>, <c>New</c>, <c>Edit</c>, <c>Delete</c>, or the name of a custom action.</param>
    public bool Allows<TScope>(object row, TScope? scope, string action) where TScope : class
    {
        foreach (var rule in RulesFor<TScope>(row))
        {
            if (rule.VisibleWith.Count > 0 || rule.Checks.Count > 0)
                throw new NotSupportedException($"The access rule '{rule.Name}' asks about other rows, so it needs a test with a database.");
            if (rule.Predicates.Count == 0)
                continue;
            if (rule.For(action) is not { } expression)
            {
                if (rule.DecidesWho) return false;
                continue;
            }
            if (!(bool)AccessRuleBinder.Bind(expression.Lambda, scope).Compile().DynamicInvoke(row)!)
                return false;
        }
        return true;
    }

    /// <summary>The attributes of the row that are hidden from a caller with this scope.</summary>
    public IReadOnlyCollection<string> Hidden<TScope>(object row, TScope? scope, string action) where TScope : class
        => [.. RulesFor<TScope>(row)
            .SelectMany(rule => rule.Hidden)
            .Where(hide => hide.On.Count == 0 || hide.On.Contains(action, StringComparer.OrdinalIgnoreCase))
            .Where(hide => !(bool)AccessRuleBinder.Bind(hide.Unless.Lambda, scope).Compile().DynamicInvoke(row)!)
            .SelectMany(hide => hide.Attributes)
            .Distinct()];

    /// <summary>Whether the class states that the type needs no row rule.</summary>
    public bool IsExempt(Type type) => declared.Exemptions.Any(exemption => exemption.Type == type);

    private List<AccessRuleDeclaration> RulesFor<TScope>(object row)
    {
        var rules = declared.Rules.Where(rule => rule.RowType.IsInstanceOfType(row)).ToList();
        if (rules.Count == 0 && !IsExempt(row.GetType()))
            throw new InvalidOperationException($"{declared.Owner.Name} declares nothing for {row.GetType().Name}.");
        if (rules.FirstOrDefault(rule => rule.ScopeType != typeof(TScope)) is { } other)
            throw new InvalidOperationException($"The access rule '{other.Name}' reads the scope {other.ScopeType.Name}, and the test gave a {typeof(TScope).Name}.");
        return rules;
    }
}

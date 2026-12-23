using System.Collections.Concurrent;
using System.Linq.Expressions;
using System.Reflection;
using System.Runtime.CompilerServices;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;

namespace MintPlayer.Spark.Services;

/// <summary>Every declared access rule of the application and its libraries (#912). Built once, from fresh instances.</summary>
internal interface IAccessRuleCatalog
{
    IReadOnlyList<AccessRuleDeclaration> Rules { get; }

    IReadOnlyList<AccessExemption> Exemptions { get; }

    /// <summary>The library rules the application replaced, with its reasons.</summary>
    IReadOnlyList<(AccessRuleDeclaration Rule, string Reason)> Replaced { get; }

    /// <summary>What is wrong with the declarations themselves. Startup refuses on any.</summary>
    IReadOnlyList<string> Problems { get; }

    IReadOnlyList<AccessRuleDeclaration> For(Type entityType);

    AccessScopeDeclaration ScopeOf(AccessRuleDeclaration rule);
}

[Register(typeof(IAccessRuleCatalog), ServiceLifetime.Singleton)]
internal sealed partial class AccessRuleCatalog : IAccessRuleCatalog
{
    [Inject] private readonly IServiceScopeFactory scopeFactory;
    [Inject] private readonly IEnumerable<AccessRulesRegistration> registrations;

    private readonly ConcurrentDictionary<Type, IReadOnlyList<AccessRuleDeclaration>> byType = new();
    private readonly Lock gate = new();
    private Declared? declared;

    private sealed record Declared(
        IReadOnlyList<AccessRuleDeclaration> Rules,
        IReadOnlyList<AccessExemption> Exemptions,
        IReadOnlyDictionary<(Type Owner, Type Scope), AccessScopeDeclaration> Scopes,
        IReadOnlyList<(AccessRuleDeclaration, string)> Replaced,
        IReadOnlyList<string> Problems);

    public IReadOnlyList<AccessRuleDeclaration> Rules => Get().Rules;

    public IReadOnlyList<AccessExemption> Exemptions => Get().Exemptions;

    public IReadOnlyList<(AccessRuleDeclaration Rule, string Reason)> Replaced => Get().Replaced;

    public IReadOnlyList<string> Problems => Get().Problems;

    public IReadOnlyList<AccessRuleDeclaration> For(Type entityType)
        => byType.GetOrAdd(entityType, type => [.. Rules.Where(rule => rule.RowType.IsAssignableFrom(type))]);

    public AccessScopeDeclaration ScopeOf(AccessRuleDeclaration rule)
        => Get().Scopes.GetValueOrDefault((rule.Owner, rule.ScopeType))
            ?? throw new InvalidOperationException(MissingScope(rule));

    private Declared Get()
    {
        if (declared is { } known)
            return known;
        lock (gate)
            return declared ??= Build();
    }

    private Declared Build()
    {
        var problems = new List<string>();
        var rules = new List<AccessRuleDeclaration>();
        var exemptions = new List<AccessExemption>();
        var scopes = new Dictionary<(Type, Type), AccessScopeDeclaration>();
        var replaced = new List<(AccessRuleDeclaration, string)>();

        var applications = registrations.Where(r => r.IsApplication).ToList();
        if (applications.Count > 1)
            problems.Add($"An application has one access rules class, and this one registers {Join(applications.Select(a => a.Rules.Name))}.");

        using (var services = scopeFactory.CreateScope())
        {
            foreach (var registration in registrations)
            {
                var builder = ((SparkAccessRules)services.ServiceProvider.GetRequiredService(registration.Rules)).Declare();
                rules.AddRange(builder.Rules);
                exemptions.AddRange(builder.Exemptions);
                scopes.Add((registration.Rules, typeof(NoAccessScope)), new(
                    registration.Rules, typeof(NoAccessScope), PerTarget: false, (_, _, _) => ValueTask.FromResult<object?>(NoAccessScope.Instance)));
                foreach (var scope in builder.Scopes)
                {
                    if (!scopes.TryAdd((registration.Rules, scope.ScopeType), scope))
                        problems.Add($"{registration.Rules.Name} declares the scope {scope.ScopeType.Name} twice.");
                }
            }
        }

        foreach (var twice in rules.GroupBy(r => (r.Owner, r.Name)).Where(g => g.Count() > 1))
            problems.Add($"{twice.Key.Owner.Name} has {twice.Count()} access rules named '{twice.Key.Name}'. A name is unique in its class.");

        foreach (var application in applications)
        {
            foreach (var replacement in application.Rules.GetCustomAttributes<ReplacesAccessRuleAttribute>())
            {
                var found = rules.Where(r => r.Owner != application.Rules && r.Name == replacement.Rule).ToList();
                if (found.Count != 1)
                    problems.Add($"{application.Rules.Name} replaces the access rule '{replacement.Rule}', and {(found.Count == 0 ? "no library has" : "several libraries have")} a rule of that name.");
                if (string.IsNullOrWhiteSpace(replacement.Reason))
                    problems.Add($"{application.Rules.Name} replaces the access rule '{replacement.Rule}' without a reason.");
                foreach (var rule in found)
                {
                    rules.Remove(rule);
                    replaced.Add((rule, replacement.Reason));
                }
            }
        }

        foreach (var rule in rules)
            problems.AddRange(ProblemsOf(rule, scopes));
        problems.AddRange(Cycles(rules));

        foreach (var exemption in exemptions)
        {
            if (rules.FirstOrDefault(r => r.DecidesWho && r.RowType.IsAssignableFrom(exemption.Type)) is { } clash)
                problems.Add($"{exemption.Type.Name} is in NoRowRule and also has the access rule '{clash.Name}' of {clash.Owner.Name}. State one of the two.");
        }

        return new(rules, exemptions, scopes, replaced, problems);
    }

    private static IEnumerable<string> ProblemsOf(
        AccessRuleDeclaration rule, Dictionary<(Type, Type), AccessScopeDeclaration> scopes)
    {
        if (!scopes.ContainsKey((rule.Owner, rule.ScopeType)))
            yield return MissingScope(rule);

        if (rule.Predicates.Count > 0 && !rule.Predicates.ContainsKey(AccessRuleDeclaration.ReadKey) && rule.DecidesWho)
            yield return $"The access rule '{rule.Name}' of {rule.Owner.Name} says nothing about Read. Add .Read(…), if need be (row, me) => true.";

        if (rule.Predicates.Count == 0 && rule.VisibleWith.Count == 0 && rule.Checks.Count == 0 && rule.Hidden.Count == 0)
            yield return $"The access rule '{rule.Name}' of {rule.Owner.Name} says nothing.";

        var expressions = rule.Predicates.Values
            .Concat(rule.Hidden.Select(h => h.Unless))
            .Concat(rule.VisibleWith);
        foreach (var expression in expressions)
        {
            if (CapturedVariable.In(expression.Lambda) is { } name)
                yield return $"The access rule '{rule.Name}' of {rule.Owner.Name} uses the variable '{name}' from outside its lambda: {expression.Text}. "
                    + "A rule is declared once for everyone, so take the value from the scope.";
        }

        foreach (var reference in rule.VisibleWith)
        {
            if (TargetOf(reference) is null)
                yield return $"The access rule '{rule.Name}' of {rule.Owner.Name} has .VisibleWith({reference.Text}), which is no property with [Reference].";
        }
    }

    /// <summary>The type a <c>VisibleWith</c> property refers to, or null when it has no <see cref="ReferenceAttribute"/>.</summary>
    internal static Type? TargetOf(AccessExpression reference)
    {
        var body = reference.Lambda.Body;
        while (body is UnaryExpression { NodeType: ExpressionType.Convert } convert)
            body = convert.Operand;
        return (body as MemberExpression)?.Member.GetCustomAttribute<ReferenceAttribute>()?.TargetType;
    }

    /// <summary>A row that is visible with a row that is visible with the first would never be decided.</summary>
    private static IEnumerable<string> Cycles(IReadOnlyList<AccessRuleDeclaration> rules)
    {
        IEnumerable<Type> Next(Type type) => rules
            .Where(r => r.RowType.IsAssignableFrom(type))
            .SelectMany(r => r.VisibleWith)
            .Select(TargetOf)
            .OfType<Type>();

        foreach (var start in rules.Where(r => r.VisibleWith.Count > 0).Select(r => r.RowType).Distinct())
        {
            var seen = new HashSet<Type>();
            var open = new Queue<Type>(Next(start));
            while (open.TryDequeue(out var type))
            {
                if (type == start)
                {
                    yield return $"{start.Name} is visible with a row that is itself visible with {start.Name}, so neither can be decided.";
                    break;
                }
                if (seen.Add(type))
                    foreach (var next in Next(type)) open.Enqueue(next);
            }
        }
    }

    private static string MissingScope(AccessRuleDeclaration rule)
        => $"The access rule '{rule.Name}' of {rule.Owner.Name} uses the scope {rule.ScopeType.Name}, which that class does not declare with rules.Scope(…).";

    private static string Join(IEnumerable<string> names) => string.Join(", ", names);

    /// <summary>Finds a local variable or a field of <c>this</c> that a lambda captured.</summary>
    private sealed class CapturedVariable : ExpressionVisitor
    {
        private string? name;

        public static string? In(LambdaExpression lambda)
        {
            var visitor = new CapturedVariable();
            visitor.Visit(lambda.Body);
            return visitor.name;
        }

        protected override Expression VisitMember(MemberExpression node)
        {
            if (node.Expression is ConstantExpression { Value: { } holder }
                && (holder is SparkAccessRules || holder.GetType().IsDefined(typeof(CompilerGeneratedAttribute), inherit: false)))
                name ??= node.Member.Name;
            return base.VisitMember(node);
        }

        protected override Expression VisitConstant(ConstantExpression node)
        {
            if (node.Value is SparkAccessRules)
                name ??= "this";
            return node;
        }
    }
}

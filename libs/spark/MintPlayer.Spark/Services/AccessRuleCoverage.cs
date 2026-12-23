using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Whether every entity type is declared in an access rules class (#912, D5), and which types exist only inside another
/// document.
/// </summary>
internal interface IAccessRuleCoverage
{
    /// <summary>
    /// Whether rows of the type exist only inside another document, and nothing declares the type. Such a row follows its
    /// parent, so a document of the type on its own is refused, whatever rights the type holds.
    /// </summary>
    bool IsEmbeddedOnly(Type entityType);

    /// <summary>The undeclared types, and the granted writes that no rule covers. Startup refuses on any.</summary>
    IReadOnlyList<string> Validate(SecurityConfiguration configuration);
}

/// <summary>
/// Switches the "every type is declared" part of the check off, for a test host whose model is a fixture. An application has
/// no way to register it.
/// </summary>
internal sealed record AccessRuleCoverageOptions(bool EveryTypeIsDeclared);

[Register(typeof(IAccessRuleCoverage), ServiceLifetime.Singleton)]
internal sealed partial class AccessRuleCoverage : IAccessRuleCoverage
{
    private static readonly string[] WriteActions = ["New", "Edit", "Delete", "Restore", "Purge", "Revert"];

    [Inject] private readonly IAccessRuleCatalog catalog;
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly IQueryLoader queryLoader;
    [Inject] private readonly IServiceScopeFactory scopeFactory;
    [Inject] private readonly AccessRuleCoverageOptions? options;

    private readonly Lock gate = new();
    private IReadOnlySet<Type>? embeddedOnly;

    public bool IsEmbeddedOnly(Type entityType)
    {
        if (embeddedOnly is { } known)
            return known.Contains(entityType);
        lock (gate)
            return (embeddedOnly ??= FindEmbeddedOnly()).Contains(entityType);
    }

    public IReadOnlyList<string> Validate(SecurityConfiguration configuration)
    {
        var problems = new List<string>();
        var types = modelLoader.GetEntityTypes().ToList();

        if (options is not { EveryTypeIsDeclared: false })
        {
            var undeclared = types
                .Where(type => Resolve(type) is { } clr && SparkStoredTypes.HasDocuments(clr) && !IsDeclared(clr) && !IsEmbeddedOnly(clr))
                .Select(type => type.Name)
                .Order(StringComparer.Ordinal)
                .ToList();
            if (undeclared.Count > 0)
                problems.Add($"No access rule says who may reach the rows of {string.Join(", ", undeclared)}. Give each one a rule in the application's "
                    + "SparkAccessRules class, or name it in rules.NoRowRule(\"why every row is fine for whoever holds the right\", typeof(…)).");
        }

        var byName = types.ToDictionary(type => type.Name, StringComparer.OrdinalIgnoreCase);
        var customActions = CustomActions();
        var uncovered = new SortedDictionary<string, SortedSet<string>>(StringComparer.Ordinal);
        foreach (var right in configuration.Rights)
        {
            if (right.IsDenied || string.IsNullOrEmpty(right.Resource) || SparkAttributeRights.TrySplit(right.Resource, out _, out _, out _))
                continue;

            var pattern = ResourcePattern.Parse(right.Resource);
            if (!byName.TryGetValue(pattern.Target, out var type) || Resolve(type) is not { } clr)
                continue;

            foreach (var action in SparkCombinedActions.Expand(pattern.Action))
            {
                // A custom action follows the write rule, so without one it is granted and yet refused on every row.
                var write = WriteActions.FirstOrDefault(w => string.Equals(w, action, StringComparison.OrdinalIgnoreCase))
                    ?? (customActions.TryGetValue(action, out var custom) ? custom : null);
                if (write is null)
                    continue;
                foreach (var rule in catalog.For(clr))
                {
                    if (rule.DecidesWho && rule.Predicates.Count > 0 && rule.For(write) is null)
                        Add(uncovered, $"The access rule '{rule.Name}' of {rule.Owner.Name} says nothing about", $"{write}/{type.Name}");
                }
            }
        }

        foreach (var (rule, rights) in uncovered)
            problems.Add($"{rule} {string.Join(", ", rights)}, which security.json grants. Add .Write(…), or .WriteAsRead() when whoever reads a row may write it.");

        return problems;

        static void Add(SortedDictionary<string, SortedSet<string>> all, string key, string value)
        {
            if (!all.TryGetValue(key, out var values))
                all[key] = values = new(StringComparer.Ordinal);
            values.Add(value);
        }
    }

    private bool IsDeclared(Type type)
        => catalog.For(type).Any(rule => rule.DecidesWho && (rule.Predicates.Count > 0 || rule.VisibleWith.Count > 0 || rule.Checks.Count > 0))
            || catalog.Exemptions.Any(exemption => exemption.Type == type);

    /// <summary>
    /// The types that another type embeds, minus those with a list or a place in the context of their own: their rows are
    /// documents too, so they need a declaration.
    /// </summary>
    private IReadOnlySet<Type> FindEmbeddedOnly()
    {
        var types = modelLoader.GetEntityTypes().ToList();
        var embedded = types
            .SelectMany(type => type.Attributes)
            .Select(attribute => attribute.AsDetailType)
            .OfType<string>()
            .ToHashSet(StringComparer.Ordinal);
        var listed = queryLoader.GetQueries()
            .Select(query => query.EntityType)
            .OfType<string>()
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var roots = ContextRoots();

        return types
            .Where(type => type.ClrType is { } name && embedded.Contains(name) && !listed.Contains(type.Name))
            .Select(Resolve)
            .OfType<Type>()
            .Where(type => !roots.Contains(type) && !IsDeclared(type))
            .ToHashSet();
    }

    private HashSet<Type> ContextRoots()
    {
        using var scope = scopeFactory.CreateScope();
        return scope.ServiceProvider.GetService<SparkContext>() is { } context
            ? [.. context.GetType().GetProperties()
                .Select(property => property.PropertyType)
                .Where(type => type.IsGenericType && type.GetGenericTypeDefinition() == typeof(IQueryable<>))
                .Select(type => type.GetGenericArguments()[0])]
            : [];
    }

    private HashSet<string> CustomActions()
    {
        using var scope = scopeFactory.CreateScope();
        return new(scope.ServiceProvider.GetService<ICustomActionResolver>()?.GetRegisteredActionNames() ?? [], StringComparer.OrdinalIgnoreCase);
    }

    private static Type? Resolve(EntityTypeDefinition type)
        => SparkComposedQueries.IsComposed(type) ? null : SparkTypeResolver.ResolveClrType(type.ClrType!);
}

using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using System.Collections.Generic;
using System.Linq;

namespace MintPlayer.Spark.SourceGenerators.Diagnostics;

public sealed partial class SparkContextFilterAnalyzer
{
    private const string ActionsBaseName = "MintPlayer.Spark.Actions.DefaultPersistentObjectActions`1";
    private const string RowPolicyName = "MintPlayer.Spark.Abstractions.Authorization.IRowPolicy";
    private const string RowFilterPolicyName = "MintPlayer.Spark.Abstractions.Authorization.RowFilterPolicy`1";
    private const string RowCheckPolicyName = "MintPlayer.Spark.Abstractions.Authorization.RowCheckPolicy`1";
    private const string AbstractionsAssemblyName = "MintPlayer.Spark.Abstractions";
    private const string VisibilityProperty = "IsVisibilityDecision";

    /// <summary>
    /// What the visibility policies of Spark's own packages cover. They override <c>AppliesTo</c>, which cannot be read from a
    /// referenced library, and "may cover anything" would silence the warning in every app that uses organizations.
    /// </summary>
    private static readonly Dictionary<string, string[]> ShippedPolicyCoverage = new()
    {
        ["MintPlayer.Spark.Organizations.Services.OrganizationRowPolicy"] =
            ["MintPlayer.Spark.Organizations.IOrganizationOwned", "MintPlayer.Spark.Organizations.Models.Organization"],
    };

    /// <summary>
    /// The row rules of a compilation, as <c>RowSecurity.GetRowRuleKinds(...).DecidesVisibility()</c> counts them at
    /// startup: an actions rule, or a row policy that decides visibility.
    /// </summary>
    private sealed class RowRules
    {
        private readonly HashSet<INamedTypeSymbol> actionsEntities = new(SymbolEqualityComparer.Default);
        private readonly List<List<INamedTypeSymbol>?> policyCoverage = [];

        public static RowRules Build(Compilation compilation, System.Threading.CancellationToken ct)
        {
            var rules = new RowRules();
            var actionsBase = compilation.GetTypeByMetadataName(ActionsBaseName);
            var filterBase = compilation.GetTypeByMetadataName(RowFilterPolicyName);
            var checkBase = compilation.GetTypeByMetadataName(RowCheckPolicyName);
            var rowPolicy = compilation.GetTypeByMetadataName(RowPolicyName);

            var assemblies = new List<IAssemblySymbol> { compilation.Assembly };
            foreach (var reference in compilation.SourceModule.ReferencedAssemblySymbols)
                if (reference.Modules.Any(m => m.ReferencedAssemblies.Any(a => a.Name == AbstractionsAssemblyName)))
                    assemblies.Add(reference);

            foreach (var assembly in assemblies)
            {
                foreach (var type in AllTypes(assembly.GlobalNamespace))
                {
                    ct.ThrowIfCancellationRequested();
                    if (type.TypeKind != TypeKind.Class)
                        continue;

                    if (actionsBase is not null)
                        rules.AddActions(type, actionsBase);

                    if (rowPolicy is not null && !type.IsAbstract && type.TypeParameters.Length == 0
                        && type.AllInterfaces.Contains(rowPolicy, SymbolEqualityComparer.Default))
                        rules.AddPolicy(type, compilation, filterBase, checkBase, ct);
                }
            }

            return rules;
        }

        public bool Covers(INamedTypeSymbol entity)
        {
            if (actionsEntities.Contains(entity))
                return true;

            foreach (var covered in policyCoverage)
            {
                // null: the policy's coverage could not be read, so it may cover anything.
                if (covered is null || covered.Any(c => IsAssignable(entity, c)))
                    return true;
            }

            return false;
        }

        private void AddActions(INamedTypeSymbol type, INamedTypeSymbol actionsBase)
        {
            var overrides = false;
            for (var current = type; current is not null; current = current.BaseType)
            {
                if (SymbolEqualityComparer.Default.Equals(current.OriginalDefinition, actionsBase))
                {
                    if (overrides && current.TypeArguments[0] is INamedTypeSymbol entity)
                        actionsEntities.Add(entity);
                    return;
                }

                if (current.GetMembers().OfType<IMethodSymbol>().Any(m =>
                        m.IsOverride && (m.Name == "GetRowFilterAsync" || m.Name == "IsAllowedAsync")))
                    overrides = true;
            }
        }

        private void AddPolicy(
            INamedTypeSymbol type, Compilation compilation, INamedTypeSymbol? filterBase, INamedTypeSymbol? checkBase,
            System.Threading.CancellationToken ct)
        {
            if (!DecidesVisibility(type, filterBase, checkBase, compilation, ct))
                return;

            policyCoverage.Add(CoveredTypes(type, filterBase, checkBase, compilation, ct));
        }

        private static bool IsTypedBase(INamedTypeSymbol type, INamedTypeSymbol? filterBase, INamedTypeSymbol? checkBase)
            => SymbolEqualityComparer.Default.Equals(type.OriginalDefinition, filterBase)
               || SymbolEqualityComparer.Default.Equals(type.OriginalDefinition, checkBase);

        /// <summary>
        /// Whether the policy's <c>IsVisibilityDecision</c> is not <see langword="false"/>. The most derived declaration
        /// decides; reaching <c>RowFilterPolicy&lt;T&gt;</c> or <c>RowCheckPolicy&lt;T&gt;</c> means the default, which is false.
        /// A value that is not a literal, or is in a referenced library, is taken as true.
        /// </summary>
        private static bool DecidesVisibility(
            INamedTypeSymbol type, INamedTypeSymbol? filterBase, INamedTypeSymbol? checkBase, Compilation compilation,
            System.Threading.CancellationToken ct)
        {
            for (var current = type; current is not null; current = current.BaseType)
            {
                if (IsTypedBase(current, filterBase, checkBase))
                    return false;

                var property = current.GetMembers().OfType<IPropertySymbol>().FirstOrDefault(p =>
                    !p.IsStatic
                    && (p.Name == VisibilityProperty
                        || p.ExplicitInterfaceImplementations.Any(i => i.Name == VisibilityProperty)));
                if (property is null)
                    continue;

                var declaration = property.DeclaringSyntaxReferences
                    .Select(r => r.GetSyntax(ct))
                    .OfType<PropertyDeclarationSyntax>()
                    .FirstOrDefault();
                var literal = declaration is null ? null : ReturnedLiteral(declaration);
                return literal != false;
            }

            // No declaration at all: the interface's default, false.
            return false;
        }

        /// <summary>The <see langword="true"/> or <see langword="false"/> a property always returns, or <see langword="null"/> when that is not a literal.</summary>
        private static bool? ReturnedLiteral(PropertyDeclarationSyntax declaration)
        {
            ExpressionSyntax? body = declaration.ExpressionBody?.Expression;
            if (body is null)
            {
                var getter = declaration.AccessorList?.Accessors
                    .FirstOrDefault(a => a.IsKind(Microsoft.CodeAnalysis.CSharp.SyntaxKind.GetAccessorDeclaration));
                body = getter?.ExpressionBody?.Expression
                    ?? (getter?.Body?.Statements is { Count: 1 } statements && statements[0] is ReturnStatementSyntax { Expression: { } returned }
                        ? returned
                        : null)
                    ?? declaration.Initializer?.Value;
            }

            while (body is ParenthesizedExpressionSyntax parenthesized)
                body = parenthesized.Expression;

            return body?.Kind() switch
            {
                Microsoft.CodeAnalysis.CSharp.SyntaxKind.TrueLiteralExpression => true,
                Microsoft.CodeAnalysis.CSharp.SyntaxKind.FalseLiteralExpression => false,
                _ => null,
            };
        }

        /// <summary>
        /// The types the policy covers, or <see langword="null"/> when that cannot be read. A policy that does not override
        /// <c>AppliesTo</c> covers its <c>T</c>; one that does is read from the <c>typeof(...)</c> in its method.
        /// </summary>
        private static List<INamedTypeSymbol>? CoveredTypes(
            INamedTypeSymbol type, INamedTypeSymbol? filterBase, INamedTypeSymbol? checkBase, Compilation compilation,
            System.Threading.CancellationToken ct)
        {
            if (ShippedPolicyCoverage.TryGetValue(type.ToDisplayString(), out var shipped))
                return shipped.Select(name => type.ContainingAssembly.GetTypeByMetadataName(name)).OfType<INamedTypeSymbol>().ToList();

            for (var current = type; current is not null; current = current.BaseType)
            {
                if (IsTypedBase(current, filterBase, checkBase))
                    return current.TypeArguments[0] is INamedTypeSymbol covered ? [covered] : null;

                var appliesTo = current.GetMembers("AppliesTo").OfType<IMethodSymbol>()
                    .FirstOrDefault(m => !m.IsStatic && m.Parameters.Length == 1);
                if (appliesTo is null)
                    continue;

                var declaration = appliesTo.DeclaringSyntaxReferences
                    .Select(r => r.GetSyntax(ct))
                    .OfType<MethodDeclarationSyntax>()
                    .FirstOrDefault();
                if (declaration is null || !compilation.ContainsSyntaxTree(declaration.SyntaxTree))
                    return null;

                var model = compilation.GetSemanticModel(declaration.SyntaxTree);
                var types = declaration.DescendantNodes()
                    .OfType<TypeOfExpressionSyntax>()
                    .Select(t => model.GetTypeInfo(t.Type, ct).Type)
                    .OfType<INamedTypeSymbol>()
                    .ToList();
                return types.Count == 0 ? null : types;
            }

            return null;
        }

        /// <summary>Whether <paramref name="entity"/> is <paramref name="target"/>, derives from it or implements it.</summary>
        private static bool IsAssignable(INamedTypeSymbol entity, INamedTypeSymbol target)
        {
            for (var current = entity; current is not null; current = current.BaseType)
                if (Matches(current, target))
                    return true;

            return entity.AllInterfaces.Any(i => Matches(i, target));
        }

        private static bool Matches(INamedTypeSymbol type, INamedTypeSymbol target)
            => SymbolEqualityComparer.Default.Equals(type, target)
               || SymbolEqualityComparer.Default.Equals(type.OriginalDefinition, target.OriginalDefinition);
    }
}

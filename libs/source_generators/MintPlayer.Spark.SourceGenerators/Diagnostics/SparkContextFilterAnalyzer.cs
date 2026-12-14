using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;
using MintPlayer.Spark.SourceGenerators.Models;
using MintPlayer.Spark.SourceGenerators.Naming;
using System.Collections.Generic;
using System.Collections.Immutable;
using System.Linq;

namespace MintPlayer.Spark.SourceGenerators.Diagnostics;

/// <summary>
/// SPARK070 (#297): a public <c>IQueryable&lt;T&gt;</c> property of a <c>SparkContext</c> whose getter filters its
/// source, where nothing in the compilation gives <c>T</c> a row rule.
/// </summary>
/// <remarks>
/// <para>
/// Such a property scopes the <b>grid</b> only. A by-id read, save or delete never consults it; they consult row
/// rules (<c>RowSecurity</c>). So a filter that is meant as access control is a hole (<c>docs/spark_six_issues_PRD.md</c>,
/// F6, D14, D15).
/// </para>
/// <para>
/// <b>A filter</b> is a <c>Where</c>, <c>Take</c>, <c>Skip</c>, <c>TakeWhile</c>, <c>SkipWhile</c>, <c>TakeLast</c>,
/// <c>SkipLast</c>, <c>Intersect</c> or <c>Except</c> in the chain of the getter's expression (an expression body, a
/// getter with an expression body, or the expressions of the getter's <c>return</c> statements). <c>Session.Query&lt;T&gt;()</c>,
/// <c>Session.Query&lt;T, TView&gt;()</c> and a sort on top of them are not filters. A plain root
/// (<see cref="PlainRootClassifier.IsPlainRoot"/>) is never a filter. A property of a view row (<c>[FromIndex]</c> or a
/// <c>SparkView&lt;TRow&gt;</c>) is skipped: a row of a view has no by-id read.
/// </para>
/// <para>
/// <b>A row rule</b> silences the warning for <c>T</c> (the same two sources as <c>RowSecurity.GetRowRuleKinds</c>, with
/// <c>RowRuleKinds.DecidesVisibility</c>):
/// </para>
/// <list type="bullet">
/// <item>an actions class for exactly <c>T</c> (a <c>DefaultPersistentObjectActions&lt;T&gt;</c> subclass) that overrides
/// <c>GetRowFilterAsync</c> or <c>IsAllowedAsync</c>, itself or in a base class between it and
/// <c>DefaultPersistentObjectActions&lt;T&gt;</c>;</item>
/// <item>a row policy (<c>IRowPolicy</c>) that covers <c>T</c>, a base type of <c>T</c> or an interface it implements, and
/// whose <c>IsVisibilityDecision</c> is not <see langword="false"/>. A soft-delete policy, which keeps the default, does not
/// silence it.</item>
/// </list>
/// <para>
/// <b>What it cannot see</b>, and what it does then (it stays silent where it cannot judge):
/// </para>
/// <list type="bullet">
/// <item>A getter that calls a helper method, reads a local or another property: the helper may filter, so nothing is reported.
/// A <c>Where</c> anywhere in the chain is still found, also under an extension method that is not LINQ.</item>
/// <item>A policy's <c>IsVisibilityDecision</c> that is not a literal <c>true</c> or <c>false</c> in source, or any
/// override in a referenced library (its body is not readable): taken as <c>true</c>.</item>
/// <item>A policy's <c>AppliesTo</c> that is overridden and has no <c>typeof(...)</c> in source, or is in a referenced
/// library: taken as covering every type, so it silences the warning for the whole compilation. The organizations
/// package's policy is known by name (<c>ShippedPolicyCoverage</c>). Referenced assemblies are searched when they reference
/// <c>MintPlayer.Spark.Abstractions</c>.</item>
/// <item>Whether a policy is registered (<c>AddSparkRowPolicy</c>), whether an actions class is the one the app resolves, and
/// a policy that decides per type at run time.</item>
/// <item>A filter inside a view's own map, which the property only names.</item>
/// </list>
/// Test projects (<c>IsTestProject</c>) are left out, as SPARK069 does. There is no code fix: the right rule is the application's.
/// </remarks>
[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed partial class SparkContextFilterAnalyzer : DiagnosticAnalyzer
{
    private const string SparkContextName = "MintPlayer.Spark.SparkContext";
    private const string RootQueryableName = "System.Linq.IQueryable`1";
    private const string SparkViewName = "MintPlayer.Spark.Abstractions.Views.SparkView`1";
    private const string SessionNamespace = "MintPlayer.Spark.Abstractions.Storage";
    private const string TestProjectProperty = "build_property.IsTestProject";

    private static readonly ImmutableHashSet<string> FilterOperators = ImmutableHashSet.Create(
        "Where", "Take", "Skip", "TakeWhile", "SkipWhile", "TakeLast", "SkipLast", "Intersect", "Except");

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => [FilteredPropertyRule];

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();
        context.RegisterCompilationStartAction(start =>
        {
            if (start.Options.AnalyzerConfigOptionsProvider.GlobalOptions.TryGetValue(TestProjectProperty, out var test)
                && string.Equals(test, "true", System.StringComparison.OrdinalIgnoreCase))
                return;

            var sparkContext = start.Compilation.GetTypeByMetadataName(SparkContextName);
            var rootQueryable = start.Compilation.GetTypeByMetadataName(RootQueryableName);
            if (sparkContext is null || rootQueryable is null)
                return;

            var sparkView = start.Compilation.GetTypeByMetadataName(SparkViewName);
            start.RegisterCompilationEndAction(end => Analyze(end, sparkContext, rootQueryable, sparkView));
        });
    }

    private sealed class Candidate(IPropertySymbol property, INamedTypeSymbol entity, Location location)
    {
        public IPropertySymbol Property { get; } = property;
        public INamedTypeSymbol Entity { get; } = entity;
        public Location Location { get; } = location;
    }

    private static void Analyze(
        CompilationAnalysisContext context, INamedTypeSymbol sparkContext, INamedTypeSymbol rootQueryable, INamedTypeSymbol? sparkView)
    {
        var compilation = context.Compilation;
        var candidates = new List<Candidate>();
        foreach (var type in AllTypes(compilation.Assembly.GlobalNamespace))
        {
            if (type.TypeKind != TypeKind.Class || !DerivesFrom(type, sparkContext))
                continue;

            foreach (var property in type.GetMembers().OfType<IPropertySymbol>())
            {
                context.CancellationToken.ThrowIfCancellationRequested();
                if (Describe(property, rootQueryable, sparkView, compilation, context.CancellationToken) is { } candidate)
                    candidates.Add(candidate);
            }
        }

        if (candidates.Count == 0)
            return;

        var rules = RowRules.Build(compilation, context.CancellationToken);
        foreach (var candidate in candidates)
        {
            if (rules.Covers(candidate.Entity))
                continue;

            context.ReportDiagnostic(Diagnostic.Create(
                FilteredPropertyRule,
                candidate.Location,
                $"{candidate.Property.ContainingType.Name}.{candidate.Property.Name}",
                candidate.Entity.Name));
        }
    }

    private static Candidate? Describe(
        IPropertySymbol property, INamedTypeSymbol rootQueryable, INamedTypeSymbol? sparkView, Compilation compilation,
        System.Threading.CancellationToken ct)
    {
        if (property.IsStatic || property.IsIndexer || property.DeclaredAccessibility != Accessibility.Public)
            return null;
        if (property.IsIgnoredForSparkModel())
            return null;
        if (property.Type is not INamedTypeSymbol { TypeArguments.Length: 1 } queryable
            || !SymbolEqualityComparer.Default.Equals(queryable.OriginalDefinition, rootQueryable))
            return null;
        if (queryable.TypeArguments[0] is not INamedTypeSymbol entity)
            return null;
        if (entity.HasFromIndex() || (sparkView is not null && IsViewRow(entity, sparkView)))
            return null;

        var location = property.Locations.FirstOrDefault(l =>
            l.IsInSource && !l.SourceTree!.FilePath.EndsWith(".g.cs", System.StringComparison.OrdinalIgnoreCase));
        if (location is null)
            return null;

        var declaration = property.DeclaringSyntaxReferences
            .Select(r => r.GetSyntax(ct))
            .OfType<PropertyDeclarationSyntax>()
            .FirstOrDefault();
        if (declaration is null || !compilation.ContainsSyntaxTree(declaration.SyntaxTree))
            return null;

        if (PlainRootClassifier.IsPlainRoot(property, entity, compilation, ct))
            return null;

        var model = compilation.GetSemanticModel(declaration.SyntaxTree);
        if (!ReturnedExpressions(declaration).Any(expression => FiltersSource(expression, model, ct)))
            return null;

        return new Candidate(property, entity, location);
    }

    /// <summary>The expressions a getter can return: its expression body, or the operand of each <c>return</c>.</summary>
    private static IEnumerable<ExpressionSyntax> ReturnedExpressions(PropertyDeclarationSyntax declaration)
    {
        if (declaration.ExpressionBody is { } propertyBody)
        {
            yield return propertyBody.Expression;
            yield break;
        }

        var getter = declaration.AccessorList?.Accessors.FirstOrDefault(a => a.IsKind(SyntaxKind.GetAccessorDeclaration));
        if (getter is null)
            yield break;

        if (getter.ExpressionBody is { } getterBody)
        {
            yield return getterBody.Expression;
            yield break;
        }

        if (getter.Body is null)
            yield break;

        var returns = getter.Body
            .DescendantNodes(node => node is not (LambdaExpressionSyntax or AnonymousFunctionExpressionSyntax or LocalFunctionStatementSyntax))
            .OfType<ReturnStatementSyntax>();
        foreach (var statement in returns)
            if (statement.Expression is { } returned)
                yield return returned;
    }

    /// <summary>
    /// Whether a filter operator is in the call chain of <paramref name="expression"/>. The chain is followed through
    /// every extension method, down to the source; it stops at anything else (a helper, a local, a property), where it
    /// cannot judge and so answers no.
    /// </summary>
    private static bool FiltersSource(ExpressionSyntax expression, SemanticModel model, System.Threading.CancellationToken ct)
    {
        var current = expression;
        while (true)
        {
            while (current is ParenthesizedExpressionSyntax parenthesized)
                current = parenthesized.Expression;

            if (current is not InvocationExpressionSyntax invocation)
                return false;
            if (model.GetSymbolInfo(invocation, ct).Symbol is not IMethodSymbol method)
                return false;
            if (method.Name == "Query" && method.ContainingType?.ContainingNamespace?.ToDisplayString() == SessionNamespace)
                return false;
            if (!method.IsExtensionMethod)
                return false;
            if (FilterOperators.Contains(method.Name))
                return true;

            ExpressionSyntax? source = null;
            if (method.ReducedFrom is not null)
                source = (invocation.Expression as MemberAccessExpressionSyntax)?.Expression;
            else if (invocation.ArgumentList.Arguments.Count > 0)
                source = invocation.ArgumentList.Arguments[0].Expression;

            if (source is null)
                return false;
            current = source;
        }
    }

    private static bool IsViewRow(INamedTypeSymbol type, INamedTypeSymbol sparkView)
    {
        for (var current = type.BaseType; current is not null; current = current.BaseType)
            if (SymbolEqualityComparer.Default.Equals(current.OriginalDefinition, sparkView))
                return true;

        return false;
    }

    private static bool DerivesFrom(INamedTypeSymbol type, INamedTypeSymbol baseType)
    {
        for (var current = type.BaseType; current is not null; current = current.BaseType)
            if (SymbolEqualityComparer.Default.Equals(current, baseType))
                return true;

        return false;
    }

    /// <summary>Every type of a namespace tree, nested types included.</summary>
    internal static IEnumerable<INamedTypeSymbol> AllTypes(INamespaceSymbol ns)
    {
        foreach (var type in ns.GetTypeMembers())
            foreach (var nested in WithNested(type))
                yield return nested;

        foreach (var child in ns.GetNamespaceMembers())
            foreach (var type in AllTypes(child))
                yield return type;
    }

    private static IEnumerable<INamedTypeSymbol> WithNested(INamedTypeSymbol type)
    {
        yield return type;
        foreach (var nested in type.GetTypeMembers())
            foreach (var inner in WithNested(nested))
                yield return inner;
    }
}

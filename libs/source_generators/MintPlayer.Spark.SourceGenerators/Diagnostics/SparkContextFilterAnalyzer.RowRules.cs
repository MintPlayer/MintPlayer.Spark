using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using MintPlayer.Spark.SourceGenerators.Generators;
using System.Collections.Generic;
using System.Linq;

namespace MintPlayer.Spark.SourceGenerators.Diagnostics;

public sealed partial class SparkContextFilterAnalyzer
{
    private const string AbstractionsAssemblyName = "MintPlayer.Spark.Abstractions";

    /// <summary>
    /// What the access rules of Spark's own packages cover. A referenced library's method bodies cannot be read, and "may cover
    /// anything" would silence the warning in every app that uses organizations.
    /// </summary>
    private static readonly string[] ShippedCoverage =
        ["MintPlayer.Spark.Organizations.IOrganizationOwned", "MintPlayer.Spark.Organizations.Models.Organization"];

    /// <summary>
    /// The types that the compilation's access rules classes narrow (#912): <c>rules.For&lt;T&gt;()</c> with a <c>Read</c>, a
    /// <c>VisibleWith</c> or a <c>Check</c>, unless the rule says <c>DoesNotDecideWho()</c>. A <c>NoRowRule</c> does not count:
    /// it states that every row is fine, which a filtered property contradicts.
    /// </summary>
    private sealed class RowRules
    {
        private static readonly HashSet<string> Narrowing = ["Read", "VisibleWith", "Check"];

        private readonly List<INamedTypeSymbol> covered = [];
        private bool coversAnything;

        public static RowRules Build(Compilation compilation, System.Threading.CancellationToken ct)
        {
            var rules = new RowRules();
            var rulesBase = compilation.GetTypeByMetadataName(AccessRulesFilter.AccessRules);
            if (rulesBase is null)
                return rules;

            rules.covered.AddRange(ShippedCoverage.Select(compilation.GetTypeByMetadataName).OfType<INamedTypeSymbol>());

            foreach (var type in AllTypes(compilation.Assembly.GlobalNamespace))
            {
                ct.ThrowIfCancellationRequested();
                if (type.TypeKind == TypeKind.Class && DerivesFrom(type, rulesBase))
                    rules.AddDeclared(type, compilation, ct);
            }

            // Another library's rules cannot be read, so they may cover anything.
            rules.coversAnything = compilation.SourceModule.ReferencedAssemblySymbols
                .Where(a => !a.Name.StartsWith("MintPlayer.Spark", System.StringComparison.Ordinal)
                    && a.Modules.Any(m => m.ReferencedAssemblies.Any(r => r.Name == AbstractionsAssemblyName)))
                .SelectMany(a => AllTypes(a.GlobalNamespace))
                .Any(type => type.TypeKind == TypeKind.Class && !type.IsAbstract && DerivesFrom(type, rulesBase));

            return rules;
        }

        public bool Covers(INamedTypeSymbol entity) => coversAnything || covered.Any(c => IsAssignable(entity, c));

        private void AddDeclared(INamedTypeSymbol type, Compilation compilation, System.Threading.CancellationToken ct)
        {
            foreach (var reference in type.DeclaringSyntaxReferences)
            {
                var syntax = reference.GetSyntax(ct);
                if (!compilation.ContainsSyntaxTree(syntax.SyntaxTree))
                    continue;

                var model = compilation.GetSemanticModel(syntax.SyntaxTree);
                foreach (var call in syntax.DescendantNodes().OfType<InvocationExpressionSyntax>())
                {
                    if (call.Expression is not MemberAccessExpressionSyntax { Name: GenericNameSyntax { Identifier.ValueText: "For", TypeArgumentList.Arguments: { Count: 1 } arguments } })
                        continue;

                    var chain = ChainedCalls(call).ToList();
                    if (chain.Contains("DoesNotDecideWho") || !chain.Any(Narrowing.Contains))
                        continue;
                    if (model.GetTypeInfo(arguments[0], ct).Type is INamedTypeSymbol row)
                        covered.Add(row);
                }
            }
        }

        /// <summary>The names of the methods called on the result of <paramref name="call"/>, one after another.</summary>
        private static IEnumerable<string> ChainedCalls(SyntaxNode call)
        {
            var current = call;
            while (current.Parent is MemberAccessExpressionSyntax { Parent: InvocationExpressionSyntax next } member && member.Expression == current)
            {
                yield return member.Name.Identifier.ValueText;
                current = next;
            }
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

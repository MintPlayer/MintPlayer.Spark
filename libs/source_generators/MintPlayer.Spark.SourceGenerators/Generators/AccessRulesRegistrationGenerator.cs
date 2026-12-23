using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using MintPlayer.Spark.SourceGenerators.Models;
using MintPlayer.SourceGenerators.Tools;

namespace MintPlayer.Spark.SourceGenerators.Generators;

/// <summary>
/// Emits <c>AddAccessRules(this ISparkBuilder)</c>, registering the application's one class deriving from
/// <c>SparkAccessRules</c> (#912). <c>AddSparkFull</c> calls it. A second class is an error (SPARK071).
/// </summary>
[Generator(LanguageNames.CSharp)]
public class AccessRulesRegistrationGenerator : IncrementalGenerator
{
    public override void Initialize(
        IncrementalGeneratorInitializationContext context,
        IncrementalValueProvider<Settings> settingsProvider)
    {
        var rulesClassesProvider = context.SyntaxProvider
            .CreateSyntaxProvider(
                predicate: static (node, ct) => node is ClassDeclarationSyntax { BaseList.Types.Count: > 0 },
                transform: static (ctx, ct) =>
                {
                    var classSymbol = ctx.SemanticModel.GetDeclaredSymbol((ClassDeclarationSyntax)ctx.Node, ct) as INamedTypeSymbol;
                    if (!AccessRulesFilter.IsRegistrable(classSymbol))
                        return default;

                    return new AccessRulesClassInfo
                    {
                        RulesTypeName = classSymbol!.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat)
                    };
                })
            .Where(static x => x != null)
            .Collect();

        var knowsRulesProvider = context.CompilationProvider
            .Select(static (compilation, ct) => compilation.GetTypeByMetadataName(AccessRulesFilter.RegistrationExtensions) != null);

        var sourceProvider = rulesClassesProvider
            .Combine(knowsRulesProvider)
            .Combine(settingsProvider)
            .Select(static (providers, ct) =>
            {
                var rulesClasses = providers.Left.Left;
                var knowsRules = providers.Left.Right;
                var settings = providers.Right;

                return (Producer)new AccessRulesRegistrationProducer(
                    rulesClasses.Where(x => x != null).Cast<AccessRulesClassInfo>(),
                    knowsRules,
                    settings.RootNamespace ?? "GeneratedCode");
            });

        context.ProduceCode(sourceProvider);
    }
}

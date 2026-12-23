using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Diagnostics;
using MintPlayer.Spark.SourceGenerators.Generators;
using System.Collections.Concurrent;
using System.Collections.Immutable;
using System.Linq;

namespace MintPlayer.Spark.SourceGenerators.Diagnostics;

/// <summary>
/// The application's access rules class (#912): SPARK071 for a second one, SPARK072 for each library rule it replaces, and
/// SPARK073 for a replacement without a reason.
/// </summary>
/// <remarks>
/// Whether a library has a rule of the replaced name is only known once the libraries' classes have run, so startup and
/// <c>--spark-verify</c> answer that. SPARK071 is about executables that are no test project: a library's class covers its
/// own types, and tests declare as many as they need.
/// </remarks>
[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed class AccessRulesAnalyzer : DiagnosticAnalyzer
{
    private const string ReplacesAttribute = "MintPlayer.Spark.Abstractions.Authorization.ReplacesAccessRuleAttribute";
    private const string TestProjectProperty = "build_property.IsTestProject";

    internal static readonly DiagnosticDescriptor SecondClassRule = new(
        id: "SPARK071",
        title: "An application has one access rules class",
        messageFormat: "'{0}' is a second access rules class beside '{1}'. Put the rules of an application in one class.",
        category: "Security",
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true,
        description: "The row rules of an application are in one class deriving from SparkAccessRules, so there is one place to read them. The class may be partial.",
        customTags: WellKnownDiagnosticTags.CompilationEnd);

    internal static readonly DiagnosticDescriptor ReplacedRule = new(
        id: "SPARK072",
        title: "A library's access rule is replaced",
        messageFormat: "'{0}' switches off the library's access rule '{1}', and misses every later fix of it. Suppress this warning here when that is meant.",
        category: "Security",
        defaultSeverity: DiagnosticSeverity.Warning,
        isEnabledByDefault: true,
        description: "[ReplacesAccessRule] switches off a rule that a library ships for its own rows. The application's own rule then decides alone.");

    internal static readonly DiagnosticDescriptor MissingReasonRule = new(
        id: "SPARK073",
        title: "A replaced access rule needs a reason",
        messageFormat: "'{0}' replaces the access rule '{1}' without a reason. Say in Reason why the application needs another rule.",
        category: "Security",
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true,
        description: "The reason goes into the security baseline, beside the replaced rule.");

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => [SecondClassRule, ReplacedRule, MissingReasonRule];

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();
        context.RegisterCompilationStartAction(start =>
        {
            if (start.Compilation.GetTypeByMetadataName(AccessRulesFilter.AccessRules) is null)
                return;

            var replaces = start.Compilation.GetTypeByMetadataName(ReplacesAttribute);
            var classes = new ConcurrentBag<INamedTypeSymbol>();
            start.RegisterSymbolAction(symbol =>
            {
                var type = (INamedTypeSymbol)symbol.Symbol;
                if (!AccessRulesFilter.IsRegistrable(type))
                    return;
                classes.Add(type);
                if (replaces is not null)
                    ReportReplacements(symbol, type, replaces);
            }, SymbolKind.NamedType);

            var isTest = start.Options.AnalyzerConfigOptionsProvider.GlobalOptions.TryGetValue(TestProjectProperty, out var test)
                && string.Equals(test, "true", System.StringComparison.OrdinalIgnoreCase);
            var isExecutable = start.Compilation.Options.OutputKind is OutputKind.ConsoleApplication or OutputKind.WindowsApplication;
            if (isTest || !isExecutable)
                return;

            start.RegisterCompilationEndAction(end =>
            {
                var ordered = classes.OrderBy(c => c.ToDisplayString(), System.StringComparer.Ordinal).ToList();
                foreach (var second in ordered.Skip(1))
                    end.ReportDiagnostic(Diagnostic.Create(SecondClassRule, second.Locations.FirstOrDefault(), second.Name, ordered[0].Name));
            });
        });
    }

    private static void ReportReplacements(SymbolAnalysisContext context, INamedTypeSymbol type, INamedTypeSymbol replaces)
    {
        foreach (var attribute in type.GetAttributes())
        {
            if (!SymbolEqualityComparer.Default.Equals(attribute.AttributeClass, replaces))
                continue;

            var location = attribute.ApplicationSyntaxReference?.GetSyntax(context.CancellationToken).GetLocation() ?? type.Locations.FirstOrDefault();
            var rule = attribute.ConstructorArguments.FirstOrDefault().Value as string ?? "";
            context.ReportDiagnostic(Diagnostic.Create(ReplacedRule, location, type.Name, rule));

            var reason = attribute.NamedArguments.FirstOrDefault(a => a.Key == "Reason").Value.Value as string;
            if (string.IsNullOrWhiteSpace(reason))
                context.ReportDiagnostic(Diagnostic.Create(MissingReasonRule, location, type.Name, rule));
        }
    }
}

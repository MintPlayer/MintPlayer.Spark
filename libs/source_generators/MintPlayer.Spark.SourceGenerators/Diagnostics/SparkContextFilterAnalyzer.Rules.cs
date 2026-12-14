using Microsoft.CodeAnalysis;

namespace MintPlayer.Spark.SourceGenerators.Diagnostics;

public sealed partial class SparkContextFilterAnalyzer
{
    /// <summary>
    /// A warning, and suppressible: the analyzer cannot tell an authorization boundary from a convenience view
    /// (#297, <c>docs/spark_six_issues_PRD.md</c> D14).
    /// </summary>
    internal static readonly DiagnosticDescriptor FilteredPropertyRule = new(
        id: "SPARK070",
        title: "A filtered context property is not an authorization boundary",
        messageFormat: "'{0}' scopes the grid only: reading, saving or deleting a '{1}' by id bypasses it. If this is access control, give '{1}' a row rule.",
        category: "Security",
        defaultSeverity: DiagnosticSeverity.Warning,
        isEnabledByDefault: true,
        description: "A by-id read, save or delete never consults the SparkContext property, only the type's row rules (an actions class that overrides GetRowFilterAsync or IsAllowedAsync, or a row policy that decides visibility). Give the type a row rule, or suppress the warning with the reason when the property only chooses what a screen is about. See docs/guide-queries-and-sorting.md, \"A scoped property is not an authorization boundary\".",
        customTags: WellKnownDiagnosticTags.CompilationEnd);
}

using MintPlayer.Spark.SourceGenerators.Models;
using MintPlayer.SourceGenerators.Tools;
using System.CodeDom.Compiler;

namespace MintPlayer.Spark.SourceGenerators.Generators;

public class AccessRulesRegistrationProducer : Producer
{
    private readonly IEnumerable<AccessRulesClassInfo> rulesClasses;
    private readonly bool knowsRules;

    public AccessRulesRegistrationProducer(
        IEnumerable<AccessRulesClassInfo> rulesClasses,
        bool knowsRules,
        string rootNamespace)
        : base(rootNamespace, "SparkAccessRulesRegistration.g.cs")
    {
        this.rulesClasses = rulesClasses;
        this.knowsRules = knowsRules;
    }

    protected override void ProduceSource(IndentedTextWriter writer, CancellationToken cancellationToken)
    {
        // A partial class is found once per part.
        var names = rulesClasses
            .Select(r => r.RulesTypeName)
            .Distinct()
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToList();

        if (!knowsRules || names.Count == 0)
            return;

        writer.WriteLine(Header);
        writer.WriteLine();

        using (writer.OpenBlock($"namespace {RootNamespace}"))
        {
            using (writer.OpenBlock("internal static class SparkAccessRulesBuilderExtensions"))
            {
                using (writer.OpenBlock("internal static global::MintPlayer.Spark.Abstractions.Builder.ISparkBuilder AddAccessRules(this global::MintPlayer.Spark.Abstractions.Builder.ISparkBuilder builder)"))
                {
                    // All of them: SPARK071 stops the build on a second one, and startup does where that is suppressed.
                    foreach (var name in names)
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        writer.WriteLine($"global::MintPlayer.Spark.Abstractions.Authorization.SparkAccessRulesExtensions.UseAccessRules<{name}>(builder);");
                    }
                    writer.WriteLine("return builder;");
                }
            }
        }
    }
}

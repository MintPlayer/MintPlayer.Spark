using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using MintPlayer.Spark.SourceGenerators.Models;
using MintPlayer.SourceGenerators.Tools;

namespace MintPlayer.Spark.SourceGenerators.Generators;

/// <summary>
/// Emits <c>AddLiveChannels(this ISparkBuilder)</c>, registering every channel of the project (#916): each class implementing
/// <c>ISparkLiveChannel</c>. <c>AddSparkFull</c> calls it.
/// </summary>
[Generator(LanguageNames.CSharp)]
public class LiveChannelRegistrationGenerator : IncrementalGenerator
{
    public override void Initialize(
        IncrementalGeneratorInitializationContext context,
        IncrementalValueProvider<Settings> settingsProvider)
    {
        var channelClassesProvider = context.SyntaxProvider
            .CreateSyntaxProvider(
                predicate: static (node, ct) => node is ClassDeclarationSyntax { BaseList.Types.Count: > 0 },
                transform: static (ctx, ct) =>
                {
                    var classSymbol = ctx.SemanticModel.GetDeclaredSymbol((ClassDeclarationSyntax)ctx.Node, ct) as INamedTypeSymbol;
                    if (!LiveChannelFilter.IsRegistrable(classSymbol))
                        return default;

                    return new LiveChannelClassInfo
                    {
                        ChannelTypeName = classSymbol!.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat)
                    };
                })
            .Where(static x => x != null)
            .Collect();

        // Only emit when the project can call AddLiveChannel, i.e. references MintPlayer.Spark: a library that has only the
        // abstractions leaves the registration to its application.
        var knowsChannelsProvider = context.CompilationProvider
            .Select(static (compilation, ct) => compilation.GetTypeByMetadataName(LiveChannelFilter.RegistrationExtensions) != null);

        var sourceProvider = channelClassesProvider
            .Combine(knowsChannelsProvider)
            .Combine(settingsProvider)
            .Select(static (providers, ct) =>
            {
                var channelClasses = providers.Left.Left;
                var knowsChannels = providers.Left.Right;
                var settings = providers.Right;

                return (Producer)new LiveChannelRegistrationProducer(
                    channelClasses.Where(x => x != null).Cast<LiveChannelClassInfo>(),
                    knowsChannels,
                    settings.RootNamespace ?? "GeneratedCode");
            });

        context.ProduceCode(sourceProvider);
    }
}

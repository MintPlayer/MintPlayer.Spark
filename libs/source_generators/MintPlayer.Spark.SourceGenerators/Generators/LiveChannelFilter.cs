using Microsoft.CodeAnalysis;

namespace MintPlayer.Spark.SourceGenerators.Generators;

/// <summary>
/// Which classes <c>AddLiveChannels</c> registers (#916). Linked into the AllFeatures generator, which calls
/// <c>AddLiveChannels</c> exactly when this finds one; a different filter there would call a method never generated.
/// </summary>
public static class LiveChannelFilter
{
    public const string LiveChannel = "MintPlayer.Spark.Abstractions.Live.ISparkLiveChannel";
    public const string RegistrationExtensions = "MintPlayer.Spark.Extensions.SparkBuilderLiveExtensions";

    /// <summary>A concrete, closed implementation of <c>ISparkLiveChannel</c> that the generated code can name.</summary>
    public static bool IsRegistrable(INamedTypeSymbol? classSymbol)
    {
        if (classSymbol is not { IsAbstract: false } || !classSymbol.AllInterfaces.Any(i => i.ToDisplayString() == LiveChannel))
            return false;
        for (var type = classSymbol; type != null; type = type.ContainingType)
        {
            if (type.IsGenericType || type.DeclaredAccessibility is Accessibility.Private or Accessibility.Protected)
                return false;
        }
        return true;
    }
}

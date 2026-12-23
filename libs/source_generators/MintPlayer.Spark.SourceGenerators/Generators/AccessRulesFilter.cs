using Microsoft.CodeAnalysis;

namespace MintPlayer.Spark.SourceGenerators.Generators;

/// <summary>
/// Which class <c>AddAccessRules</c> registers (#912). Linked into the AllFeatures generator, which calls
/// <c>AddAccessRules</c> exactly when this finds one; a different filter there would call a method never generated.
/// </summary>
public static class AccessRulesFilter
{
    public const string AccessRules = "MintPlayer.Spark.Abstractions.Authorization.SparkAccessRules";
    public const string RegistrationExtensions = "MintPlayer.Spark.Abstractions.Authorization.SparkAccessRulesExtensions";

    /// <summary>A concrete, closed class deriving from <c>SparkAccessRules</c> that the generated code can name.</summary>
    public static bool IsRegistrable(INamedTypeSymbol? classSymbol)
    {
        if (classSymbol is not { IsAbstract: false } || !Derives(classSymbol))
            return false;
        for (var type = classSymbol; type != null; type = type.ContainingType)
        {
            if (type.IsGenericType || type.DeclaredAccessibility is Accessibility.Private or Accessibility.Protected)
                return false;
        }
        return true;
    }

    private static bool Derives(INamedTypeSymbol type)
    {
        for (var current = type.BaseType; current != null; current = current.BaseType)
        {
            if (current.ToDisplayString() == AccessRules)
                return true;
        }
        return false;
    }
}

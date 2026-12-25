using System.Reflection;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.Spark.Abstractions.Builder;

namespace MintPlayer.Spark.Abstractions.Authorization;

/// <summary>Registers <see cref="SparkAccessRules"/> classes.</summary>
public static class SparkAccessRulesExtensions
{
    /// <summary>
    /// Registers the application's access rules class. There is one per application; the source generator's
    /// <c>spark.AddAccessRules()</c> makes this call.
    /// </summary>
    public static ISparkBuilder UseAccessRules<TRules>(this ISparkBuilder builder)
        where TRules : SparkAccessRules
    {
        ArgumentNullException.ThrowIfNull(builder);
        Register(builder.Services, typeof(TRules), isApplication: true);
        return builder;
    }

    /// <summary>Registers the access rules of a library, for its own types and interfaces. They apply on top of the application's.</summary>
    public static IServiceCollection AddSparkLibraryAccessRules<TRules>(this IServiceCollection services)
        where TRules : SparkAccessRules
    {
        ArgumentNullException.ThrowIfNull(services);
        Register(services, typeof(TRules), isApplication: false);
        return services;
    }

    /// <summary>Registers what the referenced libraries name with <see cref="SparkLibraryAccessRulesAttribute"/>.</summary>
    internal static IServiceCollection AddReferencedLibraryAccessRules(this IServiceCollection services)
    {
        foreach (var rules in ReferencedLibraryRules.Value)
            Register(services, rules, isApplication: false);
        return services;
    }

    // Both ways to find a library: the compiler drops a reference whose types the application never uses, and the recorded layers
    // still name that library; one that ships no layer (Contributions) is only used, and so found, through its types.
    private static readonly Lazy<IReadOnlyList<Type>> ReferencedLibraryRules = new(() =>
    [
        .. SparkAssemblies.SparkAware()
            .Concat(SparkLayerCatalog.Libraries.Select(library => Assembly.Load(new AssemblyName(library.AssemblyName))))
            .Distinct()
            .SelectMany(RulesOf)
            .OrderBy(rules => rules.FullName, StringComparer.Ordinal),
    ]);

    private static IEnumerable<Type> RulesOf(Assembly assembly)
    {
        try { return [.. assembly.GetCustomAttributes<SparkLibraryAccessRulesAttribute>().Select(attribute => attribute.Rules)]; }
        // As the reserved verbs: an attribute of another package whose assembly is not deployed is none of ours.
        catch (Exception ex) when (ex is FileNotFoundException or FileLoadException or TypeLoadException) { return []; }
    }

    private static void Register(IServiceCollection services, Type rules, bool isApplication)
    {
        if (services.Any(s => s.ServiceType == typeof(AccessRulesRegistration)
            && s.ImplementationInstance is AccessRulesRegistration known && known.Rules == rules))
            return;
        services.TryAddScoped(rules);
        services.AddSingleton(new AccessRulesRegistration(rules, isApplication));
    }
}

internal sealed record AccessRulesRegistration(Type Rules, bool IsApplication);

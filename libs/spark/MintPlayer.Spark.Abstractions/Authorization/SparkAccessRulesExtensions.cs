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
        Register<TRules>(builder.Services, isApplication: true);
        return builder;
    }

    /// <summary>Registers the access rules of a library, for its own types and interfaces. They apply on top of the application's.</summary>
    public static IServiceCollection AddSparkLibraryAccessRules<TRules>(this IServiceCollection services)
        where TRules : SparkAccessRules
    {
        ArgumentNullException.ThrowIfNull(services);
        Register<TRules>(services, isApplication: false);
        return services;
    }

    private static void Register<TRules>(IServiceCollection services, bool isApplication)
        where TRules : SparkAccessRules
    {
        if (services.Any(s => s.ImplementationInstance is AccessRulesRegistration known && known.Rules == typeof(TRules)))
            return;
        services.TryAddScoped<TRules>();
        services.AddSingleton(new AccessRulesRegistration(typeof(TRules), isApplication));
    }
}

internal sealed record AccessRulesRegistration(Type Rules, bool IsApplication);

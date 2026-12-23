using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>
/// The real row security over access rules classes, without a host (#912). A test host needs none of this: it takes
/// <c>spark.UseAccessRules&lt;T&gt;()</c>, or finds a fixture's class by its
/// <c>[assembly: SparkLibraryAccessRules(typeof(…))]</c>.
/// </summary>
internal static class DeclaredRules
{
    /// <summary>One request's row security. Every call is another request.</summary>
    public static RowSecurity RowSecurity(Type[] rules, IHttpContextAccessor? accessor = null, IRowRequestState? state = null, params object[] services)
    {
        var collection = new ServiceCollection();
        foreach (var service in services)
            collection.AddSingleton(service.GetType(), service);
        foreach (var type in rules)
        {
            collection.AddScoped(type);
            collection.AddSingleton(new AccessRulesRegistration(type, IsApplication: false));
        }

        var provider = collection.BuildServiceProvider();
        var catalog = new AccessRuleCatalog(
            provider.GetRequiredService<IServiceScopeFactory>(), provider.GetServices<AccessRulesRegistration>());
        catalog.Problems.Should().BeEmpty();
        return new RowSecurity(
            httpContextAccessor: accessor,
            requestState: state,
            accessRules: new AccessRuleRuntime(catalog, provider.CreateScope().ServiceProvider));
    }

    /// <summary>As the other overload, for one class.</summary>
    public static RowSecurity RowSecurity<TRules>(IHttpContextAccessor? accessor = null, params object[] services) where TRules : SparkAccessRules
        => RowSecurity([typeof(TRules)], accessor, state: null, services);
}

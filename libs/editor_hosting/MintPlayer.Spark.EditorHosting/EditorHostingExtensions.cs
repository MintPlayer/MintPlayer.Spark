using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.Spark.Abstractions.Storage;

[assembly: EndpointsMethodName("MapEditorHostingEndpoints")]

namespace MintPlayer.Spark.EditorHosting;

public static class EditorHostingExtensions
{
    /// <summary>
    /// Registers <see cref="EditorSnapshotService"/>. The application registers its <see cref="IEditorSnapshotContent"/>
    /// and <see cref="IEditorSnapshotAccess"/> (scoped, since they read the caller's session), and optionally an
    /// <see cref="IEditorSnapshotQuota"/>. <paramref name="configure"/> names the route the endpoints sit under
    /// (<see cref="EditorSnapshotOptions.RoutePrefix"/>) and the application's rate limits for them.
    /// </summary>
    public static IServiceCollection AddEditorSnapshots(this IServiceCollection services, Action<EditorSnapshotOptions>? configure = null)
    {
        var options = services.AddOptions<EditorSnapshotOptions>();
        if (configure is not null) options.Configure(configure);
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<EditorSnapshotService>();
        // A store with a schema gets a table for the snapshots (#756 M7); RavenDB needs none.
        services.AddSparkStoredType<EditorSnapshot>();
        return services;
    }

    /// <summary>
    /// Maps the snapshot endpoints under <c>{RoutePrefix}/{key}/snapshots</c>: <c>GET</c> (list), <c>POST</c> (take),
    /// <c>PUT /{id}</c> (rename), <c>POST /{id}/restore</c> and <c>DELETE /{id}</c>. Each state-changing one requires
    /// the antiforgery header; <see cref="EditorSnapshotOptions.ConfigureEndpoint"/> runs for every one.
    /// </summary>
    public static IEndpointRouteBuilder MapEditorSnapshots(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapEditorHostingEndpoints();
        return endpoints;
    }
}

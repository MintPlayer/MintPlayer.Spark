using System.Text.Json;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MintPlayer.Spark.EditorHosting;

public static class EditorHostingExtensions
{
    /// <summary>
    /// Registers <see cref="EditorSnapshotService"/>. The application registers its <see cref="IEditorSnapshotContent"/>
    /// and <see cref="IEditorSnapshotAccess"/> (scoped, since they read the caller's session), and optionally an
    /// <see cref="IEditorSnapshotQuota"/>.
    /// </summary>
    public static IServiceCollection AddEditorSnapshots(this IServiceCollection services, Action<EditorSnapshotOptions>? configure = null)
    {
        var options = services.AddOptions<EditorSnapshotOptions>();
        if (configure is not null) options.Configure(configure);
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<EditorSnapshotService>();
        return services;
    }

    /// <summary>
    /// Maps the snapshot endpoints under <c>{prefix}/{key}/snapshots</c>: <c>GET</c> (list), <c>POST</c> (take),
    /// <c>PUT /{id}</c> (rename), <c>POST /{id}/restore</c> and <c>DELETE /{id}</c>. Each state-changing one requires
    /// the antiforgery header. <paramref name="configure"/> runs for every endpoint, for the application's rate limits.
    /// </summary>
    public static void MapEditorSnapshots(this IEndpointRouteBuilder endpoints, string prefix, Action<RouteHandlerBuilder>? configure = null)
    {
        var group = endpoints.MapGroup($"{prefix.TrimEnd('/')}/{{key}}/snapshots");
        var csrf = new RequireAntiforgeryTokenAttribute(true);

        RouteHandlerBuilder Add(RouteHandlerBuilder builder, bool mutation)
        {
            if (mutation) builder.WithMetadata(csrf);
            configure?.Invoke(builder);
            return builder;
        }

        Add(group.MapGet("", (string key, EditorSnapshotService snapshots, HttpContext http)
            => snapshots.ListAsync(key, http.RequestAborted)), mutation: false);

        Add(group.MapPost("", async (string key, EditorSnapshotService snapshots, HttpContext http) =>
        {
            var (body, error) = await ReadAsync<TakeSnapshotRequest>(http);
            return error ?? await snapshots.TakeAsync(key, body, http.RequestAborted);
        }), mutation: true);

        Add(group.MapPut("/{id}", async (string key, string id, EditorSnapshotService snapshots, HttpContext http) =>
        {
            var (body, error) = await ReadAsync<RenameSnapshotRequest>(http);
            return error ?? await snapshots.RenameAsync(key, id, body, http.RequestAborted);
        }), mutation: true);

        Add(group.MapPost("/{id}/restore", async (string key, string id, EditorSnapshotService snapshots, HttpContext http) =>
        {
            var (body, error) = await ReadAsync<RestoreSnapshotRequest>(http);
            return error ?? await snapshots.RestoreAsync(key, id, body, http.RequestAborted);
        }), mutation: true);

        Add(group.MapDelete("/{id}", (string key, string id, EditorSnapshotService snapshots, HttpContext http)
            => snapshots.DeleteAsync(key, id, http.RequestAborted)), mutation: true);
    }

    /// <summary>
    /// The JSON body, or null for none (every request type is optional), or a 400. Read by hand, not bound, so that an
    /// absent body is no error and the endpoints carry no binding metadata of their own.
    /// </summary>
    private static async Task<(T? Body, IResult? Error)> ReadAsync<T>(HttpContext http) where T : class
    {
        if (http.Request.ContentLength is 0 or null && !http.Request.Headers.ContainsKey("Transfer-Encoding")) return (null, null);
        try
        {
            return (await http.Request.ReadFromJsonAsync<T>(http.RequestAborted), null);
        }
        catch (JsonException)
        {
            return (null, TypedResults.Json(new { code = "snapshot.body", message = "The body is not valid JSON." }, statusCode: StatusCodes.Status400BadRequest));
        }
    }
}

using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Files.Endpoints;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>Upload sessions' routes, mapped only with <c>spark.AddUploadSessions()</c>.</summary>
internal sealed class UploadSessionsGroup : IEndpointGroup
{
    public static string Prefix => "/spark/files/sessions";

    static bool IEndpointGroup.IsEnabled(IServiceProvider services) => services.GetService<SparkUploadSessionsExtensions.UploadSessionsMarker>() is not null;
}

internal sealed record OpenUploadSessionInput(string? Kind, string? Target, JsonElement Data);

internal sealed record CommitUploadSessionInput(JsonElement Data);

internal static class UploadSessionHttp
{
    /// <summary>A JSON body, or the default when it is empty; null when it is not JSON.</summary>
    public static async Task<(bool Ok, T? Value)> ReadAsync<T>(HttpRequest request, CancellationToken cancellationToken)
    {
        if (request.ContentLength == 0) return (true, default);
        try
        {
            return (true, await request.ReadFromJsonAsync<T>(JsonSerializerOptions.Web, cancellationToken));
        }
        catch (JsonException)
        {
            return (false, default);
        }
        catch (InvalidOperationException)
        {
            // Not a JSON content type.
            return (false, default);
        }
    }

    public static IResult NotJson() => TypedResults.Json(new { error = "Send the request as JSON.", code = "session.format" }, statusCode: StatusCodes.Status400BadRequest);
}

/// <summary><c>POST /spark/files/sessions</c>: opens a session for the signed-in user: <c>{ kind, target, data }</c>.</summary>
[MemberOf<UploadSessionsGroup>]
internal sealed partial class OpenUploadSession : IEndpoint
{
    public static string Path => "/";

    public static IEnumerable<string> Methods => ["POST"];

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => FilesHttp.RequireAntiforgery(builder);

    [Inject] private readonly UploadSessionService sessions;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var (ok, input) = await UploadSessionHttp.ReadAsync<OpenUploadSessionInput>(httpContext.Request, httpContext.RequestAborted);
        if (!ok) return UploadSessionHttp.NotJson();
        return await sessions.OpenAsync(input?.Kind, input?.Target, input?.Data ?? default, httpContext.RequestAborted);
    }
}

/// <summary>
/// <c>POST /spark/files/sessions/{session}/parts</c>: a batch of parts as multipart, the <c>parts</c> field first, each
/// part streamed to the handler.
/// </summary>
[MemberOf<UploadSessionsGroup>]
internal sealed partial class ReceiveUploadParts : IEndpoint
{
    /// <summary>Room for the <c>parts</c> field and each part's multipart framing.</summary>
    internal const long FramingSlack = UploadSessionService.MaxDeclarationBytes + 1024 * 1024;

    public static string Path => "/{session}/parts";

    public static IEnumerable<string> Methods => ["POST"];

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services)
    {
        FilesHttp.RequireAntiforgery(builder);
        // Kestrel refuses a larger body before the handler reads it.
        var max = services.GetRequiredService<IOptions<SparkUploadSessionOptions>>().Value.MaxBatchBytes;
        builder.WithMetadata(new RequestSizeLimitAttribute(max + FramingSlack));
    }

    [RouteParam] public string Session { get; set; } = "";

    [Inject] private readonly UploadSessionService sessions;

    public Task<IResult> HandleAsync(HttpContext httpContext) => sessions.ReceiveAsync(Session, httpContext);
}

/// <summary><c>POST /spark/files/sessions/{session}/commit</c>: <c>{ data }</c> to the handler's commit.</summary>
[MemberOf<UploadSessionsGroup>]
internal sealed partial class CommitUploadSession : IEndpoint
{
    public static string Path => "/{session}/commit";

    public static IEnumerable<string> Methods => ["POST"];

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => FilesHttp.RequireAntiforgery(builder);

    [RouteParam] public string Session { get; set; } = "";

    [Inject] private readonly UploadSessionService sessions;

    public async Task<IResult> HandleAsync(HttpContext httpContext)
    {
        var (ok, input) = await UploadSessionHttp.ReadAsync<CommitUploadSessionInput>(httpContext.Request, httpContext.RequestAborted);
        if (!ok) return UploadSessionHttp.NotJson();
        return await sessions.CommitAsync(Session, input?.Data ?? default, httpContext.RequestAborted);
    }
}

/// <summary><c>DELETE /spark/files/sessions/{session}</c>: aborts the session; its handler drops what its parts stored.</summary>
[MemberOf<UploadSessionsGroup>]
internal sealed partial class AbortUploadSession : IEndpoint
{
    public static string Path => "/{session}";

    public static IEnumerable<string> Methods => ["DELETE"];

    static void IEndpointBase.Configure(RouteHandlerBuilder builder, IServiceProvider services) => FilesHttp.RequireAntiforgery(builder);

    [RouteParam] public string Session { get; set; } = "";

    [Inject] private readonly UploadSessionService sessions;

    public Task<IResult> HandleAsync(HttpContext httpContext) => sessions.AbortAsync(Session, httpContext.RequestAborted);
}

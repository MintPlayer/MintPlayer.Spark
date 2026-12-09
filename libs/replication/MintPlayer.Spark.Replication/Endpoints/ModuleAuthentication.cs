using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Replication.Authentication;
using MintPlayer.Spark.Replication.Services;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>
/// Who is calling a module endpoint (<c>/spark/sync/apply</c>, <c>/spark/replication/apply</c>,
/// <c>/spark/replication/digest</c>): the calling module's certificate, checked against its pin in the registry.
/// </summary>
[Register(ServiceLifetime.Scoped)]
internal sealed partial class ModuleAuthentication
{
    [Inject] private readonly IModuleCertificateValidator validator;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
    [Inject] private readonly ILogger<ModuleAuthentication> logger;

    /// <summary>
    /// Checks <paramref name="module"/>'s certificate and, when it passes, makes the request that module's (the
    /// <c>Module:{Name}</c> group security.json grants). Returns the answer to give when it fails, or null.
    /// </summary>
    public async Task<IResult?> AuthenticateAsync(string? module)
    {
        var httpContext = httpContextAccessor.HttpContext
            ?? throw new InvalidOperationException("A module endpoint runs inside a request.");
        var validation = await validator.ValidateAsync(httpContext, module ?? string.Empty, httpContext.RequestAborted);
        switch (validation)
        {
            case ModuleCertificateValidation.MissingCertificate:
                return Results.Json(new { error = "Client certificate required" }, statusCode: 401);
            case ModuleCertificateValidation.ThumbprintMismatch:
            case ModuleCertificateValidation.UnknownModule:
                logger.LogWarning("Module call to {Path} refused: certificate validation failed for module '{Module}' ({Reason})",
                    httpContext.Request.Path, module, validation);
                return Results.Json(new { error = "Forbidden" }, statusCode: 403);
        }

        httpContext.EstablishModuleIdentity(module ?? string.Empty);
        return null;
    }
}

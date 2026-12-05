using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Exceptions;
using MintPlayer.Spark.Replication.Authentication;
using MintPlayer.Spark.Replication.Services;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>What the module endpoints share: who is calling, and whether a failure is final.</summary>
internal static class ModuleCaller
{
    /// <summary>
    /// Checks <paramref name="module"/>'s certificate and, when it passes, makes the request that module's (the
    /// <c>Module:{Name}</c> group security.json grants). Returns the answer to give when it fails.
    /// </summary>
    public static async Task<IResult?> AuthenticateAsync(
        HttpContext httpContext, IModuleCertificateValidator validator, string? module, ILogger logger)
    {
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

    /// <summary>
    /// Whether <paramref name="exception"/> refuses a change for good (D12, R6), and the reason to give the user. A
    /// right, a validation rule, a cancel, a value that cannot be read: permanent. A conflict, a timeout, an
    /// unavailable store: transient, retried.
    /// </summary>
    public static bool IsPermanent(Exception exception, out string reason)
    {
        switch (exception)
        {
            case SparkAccessDeniedException:
                reason = "This module may not make this change.";
                return true;
            case SparkSyncNotAuthorizableException:
                reason = "This collection does not accept changes from other modules.";
                return true;
            case SparkValidationException validation:
                reason = validation.Message;
                return true;
            case SparkCancelException cancel:
                reason = cancel.Message;
                return true;
            case SparkActionDisabledException:
                reason = "The change is not allowed on this row.";
                return true;
            case System.Text.Json.JsonException or FormatException or InvalidCastException or ArgumentException:
                reason = "A value could not be read.";
                return true;
            case SparkStoreConcurrencyException or TimeoutException or OperationCanceledException:
                reason = "The row changed meanwhile; retrying.";
                return false;
        }

        if (exception.GetType().Name == "SparkSaveValidationException")
        {
            reason = "The change does not pass the validation rules.";
            return true;
        }

        reason = "The change could not be applied now; retrying.";
        return false;
    }
}

using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Exceptions;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>Whether a module endpoint's failure to apply a change is final, and what to tell the user.</summary>
internal static class ChangeRefusal
{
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

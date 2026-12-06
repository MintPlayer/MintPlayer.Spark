using System.Text.Json;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Retry;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;

namespace Mercator.CustomActions;

/// <summary>
/// "Report a file" on My drawings (docs/mercator_PRD.md §5.28): a file that did not open right goes to the administrator,
/// with the user's consent. The browser does the work, through <see cref="ClientMethod"/>, as Upload does (§5.26): a
/// dialog asks for the user's consent, a note and the file, and sends it through a report's upload session. It answers
/// the report's key, and this action thanks the user.
/// <para>
/// It is on the list rather than on a drawing because a file whose import failed leaves no drawing (the upload deletes
/// it). The viewer offers the same dialog for a drawing that opened but looks wrong.
/// </para>
/// </summary>
public partial class ReportFileAction : SparkCustomAction
{
    /// <summary>The action's name in actions.json and security.json: the class's, without "Action" (Spark's resolver).</summary>
    public const string Name = "ReportFile";

    /// <summary>The browser's half, registered by the app's <c>withClientMethods</c>.</summary>
    public const string ClientMethod = "mercator.reportFile";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkStore store;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId) return;

        await manager.Retry.Invoke(ClientMethod, async () => new
        {
            reports = await ImportReportService.CountAsync(store, userId, cancellationToken),
        });

        var answer = manager.Retry.Result!;
        if (answer.Option == RetryResult.CancelOption
            || answer.Value is not { ValueKind: JsonValueKind.Object } value
            || !value.TryGetProperty("key", out var keyValue)
            || keyValue.ValueKind != JsonValueKind.String
            || keyValue.GetString() is not { Length: > 0 } key)
            return;

        // The browser's answer is its word, not proof: thank only for a complete report of the caller's.
        if (!await ImportReportService.IsSentByAsync(store, key, userId, cancellationToken))
        {
            manager.Client.Notify(
                TranslatedString.Create(
                    "The report could not be found.",
                    "Le signalement est introuvable.",
                    "De melding is niet gevonden."),
                NotificationKind.Error);
            return;
        }
        manager.Client.Notify(
            TranslatedString.Create(
                "Thank you: the file was sent. It is deleted after 30 days.",
                "Merci : le fichier a été envoyé. Il est supprimé après 30 jours.",
                "Bedankt: het bestand is verstuurd. Het wordt na 30 dagen verwijderd."),
            NotificationKind.Success);
    }
}

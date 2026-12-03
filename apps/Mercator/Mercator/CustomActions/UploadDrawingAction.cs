using System.Text.Json;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Retry;
using MintPlayer.Spark.Actions;

namespace Mercator.CustomActions;

/// <summary>
/// Upload on My drawings (docs/mercator_PRD.md §5.26): a DWG or DXF becomes a drawing, which then opens in the viewer.
/// The browser does the work, through the client method <see cref="ClientMethod"/>. It shows a dialog with a file input
/// and the import's progress, makes the drawing through the API's create, imports into it, and deletes it if the import
/// fails or is cancelled. It answers the drawing's key, and this action opens it.
/// <para>
/// The drawing is not made here: an action runs again from the top for each answered step, so a create here would run
/// twice. The API's create holds the quotas, and <c>DrawingActions.OnDisableActionsAsync</c> withholds Upload past them.
/// </para>
/// </summary>
public partial class UploadDrawingAction : SparkCustomAction
{
    /// <summary>The action's name in actions.json and security.json: the class's, without "Action" (Spark's resolver).</summary>
    public const string Name = "UploadDrawing";

    /// <summary>The browser's half, registered by the app's <c>withClientMethods</c>.</summary>
    public const string ClientMethod = "mercator.uploadDrawing";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly DrawingService drawings;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId) return;

        await manager.Retry.Invoke(ClientMethod, async () => await drawings.UploadArgumentsAsync(userId, cancellationToken));

        var answer = manager.Retry.Result!;
        if (answer.Option == RetryResult.CancelOption
            || answer.Value is not { ValueKind: JsonValueKind.Object } value
            || !value.TryGetProperty("key", out var keyValue)
            || keyValue.ValueKind != JsonValueKind.String
            || keyValue.GetString() is not { Length: > 0 } key)
            return;

        // The browser's answer is its word, not proof: open only a drawing of the caller's.
        if (!await drawings.IsOwnedAsync(key, cancellationToken))
        {
            manager.Client.Notify("The uploaded drawing could not be found among your drawings.", NotificationKind.Error);
            return;
        }
        manager.Client.Navigate(DrawingService.ViewerPath(key));
    }
}

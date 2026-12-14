using System.Text.Json;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Retry;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;

namespace Mercator.CustomActions;

/// <summary>
/// "Import" on Code libraries (docs/mercator_surveying_PRD.md D14): a <c>.fxl</c> or <c>.CDF</c> becomes a library of the
/// caller's. The browser does the work, through <see cref="ClientMethod"/>, as Upload does for a drawing: it reads the
/// file, makes a style drawing of its symbols and line styles, and stores the library through the API. It answers the
/// library's id, and this action opens it.
/// </summary>
public partial class ImportCodeLibraryAction : SparkCustomAction
{
    /// <summary>The action's name in actions.json and security.json: the class's, without "Action" (Spark's resolver).</summary>
    public const string Name = "ImportCodeLibrary";

    /// <summary>The browser's half, registered by the app's <c>withClientMethods</c>.</summary>
    public const string ClientMethod = "mercator.importCodeLibrary";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly CodeLibraryService libraries;
    [Inject] private readonly IModelLoader models;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId) return;

        await manager.Retry.Invoke(ClientMethod, () => Task.FromResult<object?>(null));

        var answer = manager.Retry.Result!;
        if (answer.Option == RetryResult.CancelOption
            || answer.Value is not { ValueKind: JsonValueKind.Object } value
            || !value.TryGetProperty("id", out var idValue)
            || idValue.ValueKind != JsonValueKind.String
            || idValue.GetString() is not { Length: > 0 } id)
            return;

        // The browser's answer is its word, not proof: open only a library of the caller's.
        if (await libraries.OwnAsync(id, userId, cancellationToken) is { } library
            && models.GetEntityTypeByName(nameof(CodeLibrary)) is { } type)
            manager.Client.Navigate(type.Id, library.Id!);
    }
}

/// <summary>
/// "Make my own copy" on a code library (docs/mercator_surveying_PRD.md D32): a starter, which nobody changes, or a library
/// of the caller's, as a new library of theirs. It opens the copy.
/// </summary>
public partial class CopyCodeLibraryAction : SparkCustomAction
{
    /// <summary>The action's name in actions.json and security.json: the class's, without "Action" (Spark's resolver).</summary>
    public const string Name = "CopyCodeLibrary";

    [Inject] private readonly IManager manager;
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly CodeLibraryService libraries;
    [Inject] private readonly IModelLoader models;

    public override async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (access.UserId is not { } userId || args.Parent?.Id is not { } id) return;
        if (await libraries.NewLibraryRefusalAsync(userId, cancellationToken) is { } refusal)
        {
            manager.Client.Notify(refusal.Say(manager), NotificationKind.Warning);
            return;
        }
        if (await libraries.CopyAsync(id, userId, cancellationToken) is { } copy
            && models.GetEntityTypeByName(nameof(CodeLibrary)) is { } type)
            manager.Client.Navigate(type.Id, copy.Id!);
    }
}

using Mintbeats.LookupReferences;
using Mintbeats.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Retry;

namespace Mintbeats.CustomActions;

/// <summary>
/// Invites an address to the song whose page it is on. Its owner only (the row rules). The answer is "Invitation sent"
/// whether or not the address has an account (#453).
/// </summary>
internal sealed partial class InviteSongMemberAction : ICustomAction
{
    public const string Name = "InviteSongMember";

    /// <summary>The prompt's form (<c>App_Data/Model/SongInvite.json</c>), never stored.</summary>
    internal const string PromptType = "SongInvite";

    [Inject] private readonly IManager manager;
    [Inject] private readonly SongInvitationService invitations;

    public async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (args.Parent?.Id is not { Length: > 0 } songId)
            return;

        var prompt = await manager.GetPersistentObjectAsync(PromptType, cancellationToken: cancellationToken);
        prompt["Role"].Value = ESongRole.Editor.ToString();
        var send = manager.GetTranslatedMessage("songs.invite");
        manager.Retry.Action(
            title: manager.GetTranslatedMessage("songs.inviteTitle"),
            options: [send],
            defaultOption: send,
            persistentObject: prompt,
            cancellable: true);

        var answer = manager.Retry.Result!;
        if (answer.Option == RetryResult.CancelOption || answer.PersistentObject is not { } form)
            return;

        var email = form.TryGetAttribute("Email", out var e) ? e.Value?.ToString() : null;
        var role = form.TryGetAttribute("Role", out var r) ? r.Value?.ToString() : null;

        var (refusal, error) = await invitations.InviteAsync(SongKeys.KeyOf(songId), email, role, cancellationToken);
        if (refusal is not null || error is not null)
        {
            manager.Client.Notify(manager.GetTranslatedMessage(refusal?.TranslationKey ?? "songs.errors.notAllowed"), NotificationKind.Error);
            return;
        }

        manager.Client.Notify(manager.GetTranslatedMessage("songs.invitationSent"), NotificationKind.Success);
        manager.Client.RefreshQuery("song-invitations");
    }
}

/// <summary>Makes a copy of the song whose page it is on, the caller's own, and opens it.</summary>
internal sealed partial class CopySongAction : ICustomAction
{
    public const string Name = "CopySong";

    [Inject] private readonly IManager manager;
    [Inject] private readonly SongContentService content;

    public async Task ExecuteAsync(CustomActionArgs args, CancellationToken cancellationToken = default)
    {
        if (args.Parent?.Id is not { Length: > 0 } songId)
            return;

        var copy = await content.CopyAsync(SongKeys.KeyOf(songId), title: null, cancellationToken);
        if (copy.Id is null)
        {
            manager.Client.Notify(manager.GetTranslatedMessage(copy.Refusal?.TranslationKey ?? "songs.errors.notAllowed"), NotificationKind.Error);
            return;
        }

        manager.Client.Notify(manager.GetTranslatedMessage("songs.copied"), NotificationKind.Success);
        manager.Client.Navigate("/songs/" + SongKeys.KeyOf(copy.Id));
    }
}

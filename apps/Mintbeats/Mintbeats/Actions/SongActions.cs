using Mintbeats.Entities;
using Mintbeats.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;

namespace Mintbeats.Actions;

/// <summary>
/// A song's page and list. Who reaches which song is the row rules' (<c>MintbeatsAccessRules</c>); here are what the server
/// keeps for itself on a save, what goes with a deleted song, and the song quota.
/// </summary>
public partial class SongActions : DefaultPersistentObjectActions<Song>, IBeforeSave<Song>, IAfterDelete<Song>
{
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongOwnerQuotas quotas;
    [Inject] private readonly SongContentStore contents;
    [Inject] private readonly SongEditing editing;
    [Inject] private readonly ITranslationsLoader? translations;

    /// <summary>
    /// The counts come from the content and the owner's name from the account: a create starts them, and an edit keeps the
    /// stored ones, whatever the client posted.
    /// </summary>
    public async ValueTask OnBeforeSaveAsync(Song entity, SaveContext context)
    {
        if (context.Before is Song stored)
        {
            entity.OwnerName = stored.OwnerName;
            entity.Bars = stored.Bars;
            entity.TrackCount = stored.TrackCount;
            entity.ContentBytes = stored.ContentBytes;
            entity.RemixOfTitle = stored.RemixOfTitle;
            entity.RemixOfAuthor = stored.RemixOfAuthor;
            entity.PublishedAt = stored.PublishedAt;
            return;
        }

        entity.OwnerName = access.UserName;
        entity.Bars = 0;
        entity.TrackCount = 0;
        entity.ContentBytes = 0;
        entity.RemixOfTitle = null;
        entity.RemixOfAuthor = null;
        entity.PublishedAt = null;

        if (access.UserId is { } userId && await quotas.NewSongAsync(userId, 0, CancellationToken.None) is { } full)
            throw new SparkValidationException(Say(full));
    }

    /// <summary>Past the song quota the list no longer offers New and says why; New is asked again at submit.</summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await quotas.NewSongAsync(userId, 0, CancellationToken.None) is not { } full) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(Say(full), NotificationKind.Warning);
    }

    /// <summary>The content, the kept saves, the named versions, the members, the invitations and what is published go with the song.</summary>
    public async ValueTask OnAfterDeleteAsync(Song entity, DeleteContext context)
    {
        await contents.DeleteAllOfAsync(context.Id, CancellationToken.None);
        editing.SongDeleted(context.Id);
    }

    private TranslatedString Say(SongRefusal refusal)
        => translations?.Resolve(refusal.TranslationKey) ?? TranslatedString.Create(refusal.Body.Code, refusal.Body.Code, refusal.Body.Code);
}

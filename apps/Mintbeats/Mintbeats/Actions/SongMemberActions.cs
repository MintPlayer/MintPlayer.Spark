using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using Mintbeats.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace Mintbeats.Actions;

/// <summary>A song's members: the list on its page, a change of role, and removal (D39).</summary>
public partial class SongMemberActions : DefaultPersistentObjectActions<SongMember>, IBeforeSave<SongMember>, IAfterSave<SongMember>, IAfterDelete<SongMember>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongEditing editing;

    /// <summary>The parent song's members (<c>Custom.SongMembers</c>). The rows are the access rules'.</summary>
    public IQueryable<SongMember> SongMembers(CustomQueryArgs args)
        => ParentSongId(args) is { } songId
            ? session.Query<SongMember>().Where(m => m.SongId == songId)
            : Enumerable.Empty<SongMember>().AsQueryable();

    /// <summary>Only the role changes, and nobody is made an owner.</summary>
    public ValueTask OnBeforeSaveAsync(SongMember entity, SaveContext context)
    {
        // Memberships are made by accepting an invitation, never by a form (New is not granted).
        if (context.Before is not SongMember stored)
            throw new SparkValidationException("A member joins by accepting an invitation.");
        if (entity.Role is not (ESongRole.Viewer or ESongRole.Editor))
            throw new SparkValidationException(TranslatedString.Create("Choose a role.", "Choisissez un rôle.", "Kies een rol."), nameof(SongMember.Role));

        entity.SongId = stored.SongId;
        entity.OwnerId = stored.OwnerId;
        entity.UserId = stored.UserId;
        entity.UserName = stored.UserName;
        entity.AddedAtUtc = stored.AddedAtUtc;
        return ValueTask.CompletedTask;
    }

    /// <summary>A member who may no longer edit loses the parts they hold; their page opens the song again, to look at.</summary>
    public ValueTask OnAfterSaveAsync(SongMember entity, SaveContext context)
    {
        if (context.Before is SongMember { Role: >= ESongRole.Editor } && entity.Role < ESongRole.Editor)
            editing.DropUser(entity.SongId, entity.UserId);
        return ValueTask.CompletedTask;
    }

    public ValueTask OnAfterDeleteAsync(SongMember entity, DeleteContext context)
    {
        editing.DropUser(entity.SongId, entity.UserId);
        return ValueTask.CompletedTask;
    }

    internal static string? ParentSongId(CustomQueryArgs args)
        => args.Parent?.Id is { Length: > 0 } id && string.Equals(args.ParentType, nameof(Song), StringComparison.OrdinalIgnoreCase) ? id : null;
}

/// <summary>A song's pending invitations (its owner); deleting one revokes it.</summary>
public partial class SongInvitationActions : DefaultPersistentObjectActions<SongInvitation>
{
    [Inject] private readonly ISparkSession session;

    public IQueryable<SongInvitation> SongInvitations(CustomQueryArgs args)
        => SongMemberActions.ParentSongId(args) is { } songId
            ? session.Query<SongInvitation>().Where(i => i.SongId == songId)
            : Enumerable.Empty<SongInvitation>().AsQueryable();
}

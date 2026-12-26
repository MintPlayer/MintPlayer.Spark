using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>
/// Moderation's interceptors on the write pipeline (#482, run by the framework, so nothing can
/// skip them):
/// <list type="bullet">
/// <item>a suspended account cannot write anything (immediate, read from the suspension document);</item>
/// <item><see cref="IModeratable.AuthorId"/> / <see cref="IModeratable.PostedAt"/> are stamped on create and immutable after;</item>
/// <item>a locked target refuses save, revert, restore, delete and purge (400 "locked") for everyone without <c>Lock/T</c>;</item>
/// <item>a new account creating too many posts a day is throttled (429);</item>
/// <item>a moderator's delete of someone else's post reverses the votes it earned, and moderator
/// restore / purge / revert / delete is audited.</item>
/// </list>
/// </summary>
/// <remarks>
/// A module <c>Sync</c> and the system context pass untouched: the owner module already decided.
/// </remarks>
internal sealed partial class ModerationInterceptor : IBeforeSave, IAfterSave, IBeforeDelete, IAfterDelete, IAfterLoad
{
    [Inject] private readonly ModerationContentRules rules;
    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly ModerationAudit audit;
    [Inject] private readonly IOptions<SparkModerationOptions> options;

    /// <summary>Every type: the suspension write block is not limited to moderatable content.</summary>
    public bool AppliesTo(Type entityType) => true;

    public async ValueTask OnBeforeSaveAsync(SaveContext context)
    {
        if (context.Operation == PersistentObjectOperation.Sync || context.IsSystemContext)
            return;

        await rules.RefuseSuspendedAsync();

        if (context.Entity is not IModeratable entity)
            return;

        if (context.Operation == PersistentObjectOperation.New)
        {
            rules.Stamp(entity);
            await rules.ThrottleNewAccountAsync();
            return;
        }

        if (context.Before is IModeratable stored)
            ModerationContentRules.Restore(entity, stored);

        if (context.PersistentObject.Id is { Length: > 0 } id)
            await rules.RefuseLockedAsync(context.EntityType, id);
        // A removed row is not saved, reverted or restored by those who may not remove; deleting it stays possible.
        await rules.RefuseRemovedAsync(context.EntityType, context.Before);
    }

    public async ValueTask OnBeforeDeleteAsync(DeleteContext context)
    {
        if (context.Operation == PersistentObjectOperation.Sync || context.IsSystemContext)
            return;

        await rules.RefuseSuspendedAsync();

        if (context.Entity is not IModeratable entity)
            return;

        await rules.RefuseLockedAsync(context.EntityType, context.Id);

        // "Content deleted by a moderator reverses its votes" (§3.12): decided here, where the author
        // and the actor are known, and done durably after the commit (ModerationVoteReversal).
        var actor = currentUser.IsAuthenticated ? currentUser.Id : null;
        if (actor is not null && actor != entity.AuthorId && options.Value.ReverseVotesOnModeratorDelete)
            context.Facts[ModerationVoteReversal.ReverseVotesFact] = "true";
    }

    public async ValueTask OnAfterSaveAsync(SaveContext context)
    {
        if (context.IsSystemContext || context.Entity is not IModeratable entity)
            return;
        if (context.Operation is PersistentObjectOperation.Revert or PersistentObjectOperation.Restore)
        {
            await audit.WriteAsync(context.Operation.ToString().ToLowerInvariant(), context.PersistentObject.Id,
                TypeName(context.EntityType), entity.AuthorId);
        }
    }

    public async ValueTask OnAfterDeleteAsync(DeleteContext context)
    {
        if (context.Operation == PersistentObjectOperation.Sync || context.IsSystemContext || context.Entity is not IModeratable entity)
            return;

        var actor = currentUser.IsAuthenticated ? currentUser.Id : null;
        var byOther = actor is not null && actor != entity.AuthorId;
        if (!byOther && !context.IsPurge)
            return;

        var typeName = TypeName(context.EntityType);
        await audit.WriteAsync(context.IsPurge ? "purge" : "delete", context.Id, typeName, entity.AuthorId);
    }

    public async ValueTask OnAfterLoadAsync(LoadContext context)
    {
        // A UI hint only — enforcement is the before-interceptors above. A locked post shows no Edit/Delete
        // to those the lock binds.
        if (context.IsSystemContext || context.PersistentObject.Id is not { Length: > 0 } id)
            return;
        if (!typeof(IModeratable).IsAssignableFrom(context.EntityType))
            return;
        if (await rules.IsLockedForCallerAsync(context.EntityType, id))
            ((IDisablable)context.PersistentObject).DisableActions("Edit", "Delete");
    }

    /// <summary>
    /// The checks a satellite write gets (<see cref="ModerationSatelliteWriteGuard"/>): the suspension of
    /// the caller, and a lock on the written document when its type is <see cref="IModeratable"/>. The
    /// target's own lock was already judged by <see cref="OnBeforeSaveAsync"/> of the target's save.
    /// </summary>
    internal async Task EnsureMayWriteSatelliteAsync(SatelliteWriteContext context)
    {
        await rules.RefuseSuspendedAsync();
        await rules.RefuseLockedAsync(context.DocumentType, context.DocumentId);
    }

    private string TypeName(Type entityType) => rules.TypeName(entityType);
}

using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation.Documents;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>
/// The rules of a write of moderatable content, shared by <see cref="ModerationInterceptor"/> (the save pipeline) and
/// <see cref="ISparkModeration.EnsureMayPostAsync{T}"/> (application code writing on its own session).
/// </summary>
[Register(ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAdd)]
internal sealed partial class ModerationContentRules
{
    public const string RemovedMessage = "This was removed by a moderator.";

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ISparkCurrentPrincipal currentUser;
    [Inject] private readonly IPermissionService permissions;
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly ModerationUserState userState;
    [Inject] private readonly IOptions<SparkModerationOptions> options;
    [Inject] private readonly TimeProvider timeProvider;

    public async Task RefuseSuspendedAsync()
    {
        if (await userState.IsCurrentUserSuspendedAsync())
            throw new SparkValidationException("Your account is suspended.");
    }

    public async Task RefuseLockedAsync(Type entityType, string id)
    {
        if (await IsLockedForCallerAsync(entityType, id))
            throw new SparkValidationException("This post is locked.");
    }

    public async Task<bool> IsLockedForCallerAsync(Type entityType, string id)
    {
        if (!typeof(IModeratable).IsAssignableFrom(entityType))
            return false;
        // Its own session: this runs for every row of a selection (its after-load hint, then its delete), and on the
        // relational and in-memory stores each ExistsAsync spends one of a session's 30 requests.
        using var check = store.OpenSession();
        if (!await check.ExistsAsync(ModerationIds.Lock(id)))
            return false;
        // Moderators of the type are exempt.
        return !await permissions.IsAllowedAsync(ModerationRights.Lock, TypeName(entityType));
    }

    /// <summary>Refuses a write of <paramref name="stored"/> when a moderator removed it, for everyone without <c>Remove/T</c>.</summary>
    public async Task RefuseRemovedAsync(Type entityType, object? stored)
    {
        if (stored is IModerationRemovable { RemovedAt: not null }
            && !await permissions.IsAllowedAsync(ModerationRights.Remove, TypeName(entityType)))
            throw new SparkValidationException(RemovedMessage);
    }

    /// <summary>The framework's members of a new row.</summary>
    public void Stamp(IModeratable entity)
    {
        entity.AuthorId = currentUser.IsAuthenticated ? currentUser.Id : null;
        entity.PostedAt = timeProvider.GetUtcNow();
        if (entity is IModerationRemovable removable)
            removable.RemovedAt = null;
    }

    /// <summary>
    /// Owned by the framework: whatever was written, the stored values stay (reputation theft otherwise), and a
    /// revert cannot hand a post to its earlier author or undo a removal.
    /// </summary>
    public static void Restore(IModeratable entity, IModeratable stored)
    {
        entity.AuthorId = stored.AuthorId;
        entity.PostedAt = stored.PostedAt;
        if (entity is IModerationRemovable removable && stored is IModerationRemovable storedRemovable)
            removable.RemovedAt = storedRemovable.RemovedAt;
    }

    /// <summary>New-account throttle (§3.12): 429 once an account younger than AccountAgeDays created MaxPostsPerDay posts today.</summary>
    public async Task ThrottleNewAccountAsync()
    {
        var snapshot = await userState.GetCurrentAsync();
        if (snapshot is null)
            return;
        var limits = options.Value.NewAccounts;
        if (snapshot.AgeDays >= limits.AccountAgeDays)
            return;

        var now = timeProvider.GetUtcNow().UtcDateTime;
        var counterId = ModerationIds.PostCounter(snapshot.UserId, ModerationIds.Day(now));
        // On the request session: committed in the same transaction as the post it counts.
        var counter = await session.LoadAsync<ModerationCounter>(counterId.Value) ?? new ModerationCounter();
        if (counter.Count >= limits.MaxPostsPerDay)
            throw new SparkThrottledException($"New accounts may post {limits.MaxPostsPerDay} times a day.", now.Date.AddDays(1) - now);
        counter.Count++;
        await session.StoreAsync(counter, counterId.Value);
        session.SetExpiry(counter, new DateTimeOffset(now.Date.AddDays(2), TimeSpan.Zero));
    }

    public async Task EnsureMayPostAsync(IModeratable entity, string id, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentException.ThrowIfNullOrEmpty(id);
        if (!currentUser.IsAuthenticated)
            throw new SparkAccessDeniedException("Moderation");

        await RefuseSuspendedAsync();

        var entityType = entity.GetType();
        object? stored;
        bool removed;
        // A side session: the caller stores its own instance under this id, so the request session must not hold another.
        using (var read = store.OpenSession())
        {
            stored = await read.LoadAsync(entityType, id, cancellationToken);
            removed = stored is null
                && await read.LoadAsync<ModerationRemoval>(ModerationIds.Removal(id).Value, cancellationToken) is { Status: not ModerationRemovalStatus.Reinstated };
        }

        if (stored is IModeratable existing)
        {
            await RefuseLockedAsync(entityType, id);
            await RefuseRemovedAsync(entityType, stored);
            Restore(entity, existing);
            return;
        }

        if (removed)
            throw new SparkValidationException(RemovedMessage);
        await ThrottleNewAccountAsync();
        Stamp(entity);
    }

    public string TypeName(Type entityType)
        => modelLoader.GetEntityTypeByClrType(entityType.FullName!)?.Name ?? entityType.Name;
}

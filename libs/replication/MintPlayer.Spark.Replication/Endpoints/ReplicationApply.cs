using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Services;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>
/// The consumer applying an owner's changes (D9): only from the module its copy names as source, written through the
/// session around the app's interceptors, so a replica write never echoes back as a write-back (F-H) and is not stamped
/// (the copy's audit fields are the owner's). Revisions follow the collection's own opt-in, at the store.
/// </summary>
/// <remarks>
/// Pending wins (D17): an attribute with a write-back of its own still open is left alone, since that write-back will
/// reach the owner and come back. A delete of the owner's always applies.
/// </remarks>
[MemberOf<SparkReplicationGroup>]
internal sealed partial class ReplicationApply : IPostEndpoint<PushRequest>
{
    public static string Path => "/apply";

    /// <summary>How often an apply reads the row again after a consumer's edit committed beside it.</summary>
    private const int MaxAttempts = 3;

    // No antiforgery metadata, as /spark/sync/apply: a module certificate is not an ambient credential.

    [Inject] private readonly ILogger<ReplicationApply> logger;
    [Inject] private readonly ModuleAuthentication authentication;
    [Inject] private readonly IServiceScopeFactory scopeFactory;
    [Inject] private readonly ReplicaCopies copies;
    [Inject] private readonly IOpenMessages openMessages;

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure)
    {
        if (failure is not null)
            logger.LogWarning(failure, "Invalid replication request body");
        return new(Results.BadRequest(new { error = "Invalid request body" }));
    }

    public override async Task<IResult> HandleAsync(PushRequest request, CancellationToken cancellationToken)
    {
        if (await authentication.AuthenticateAsync(request.SourceModule) is { } refused)
            return refused;
        if (request.Changes is not { Count: > 0 })
            return Results.BadRequest(new { error = "Request must contain at least one change" });

        var results = new List<ReplicaResult>();
        foreach (var change in request.Changes)
            results.Add(await ApplyAsync(request.SourceModule!, change, cancellationToken));
        return Results.Ok(new ReplicaResults { Results = results });
    }

    private async Task<ReplicaResult> ApplyAsync(string source, ReplicaChange change, CancellationToken cancellationToken)
    {
        ReplicaResult Result(ReplicaOutcome outcome, string? reason = null)
            => new() { Collection = change.Collection, Id = change.Id, Outcome = outcome, Reason = reason };

        // Only the module the copy names may write it (D9).
        if (copies.For(source, change.Collection) is not { } copy)
            return Result(ReplicaOutcome.Refused, $"This module keeps no copy of '{change.Collection}' from '{source}'.");

        try
        {
            using var scope = scopeFactory.CreateScope();
            var session = scope.ServiceProvider.GetRequiredService<ISparkSession>();

            if (change.Kind == ReplicaChangeKind.Delete)
            {
                if (await session.ExistsAsync(copy.Type, change.Id, cancellationToken))
                {
                    session.Delete(copy.Type, change.Id);
                    await session.SaveChangesAsync(cancellationToken);
                }
                return Result(ReplicaOutcome.Applied);
            }

            // A consumer's edit commits its row and its write-back together, and may do so while this apply runs. So the
            // row is read first and its write-backs after it, and the save is checked against the row as read: an edit
            // committed before the read is among the write-backs, and one committed after it fails the save, which reads
            // both again. Read the other way round, an edit in between was neither pending nor kept: a late or repeated
            // change of the owner's overwrote it (A4 on CI, run 47720698315, D17).
            session.OptimisticConcurrency = true;
            for (var attempt = 1; ; attempt++)
            {
                var entity = await session.LoadAsync(copy.Type, change.Id, cancellationToken);

                // A revert answers the write-back in flight, which stays open until its answer is back: it passes over
                // that one, but never over a newer edit queued behind it.
                var pending = (await openMessages.GetAsync<ReplicaWriteBack>(ReplicaWriteBack.Key(source, change.Collection, change.Id), cancellationToken))
                    .Where(open => !(change.Reverts && open.IsProcessing))
                    .Select(open => open.Message)
                    .ToList();
                if (pending.Any(p => p.Change.Kind == ReplicaChangeKind.Delete))
                    return Result(ReplicaOutcome.Applied, "This module's delete of the row is on its way.");
                var pendingNames = pending.SelectMany(p => p.Change.Values.Keys).ToHashSet(StringComparer.Ordinal);

                if (entity is null && change.Kind == ReplicaChangeKind.Update)
                    return Result(ReplicaOutcome.Missing);

                var values = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var (name, value) in change.Values)
                {
                    if (!pendingNames.Contains(name) && copy.BySource(name) is { } member)
                        values[member.Property.Name] = value;
                }

                var isNew = entity is null;
                entity ??= Activator.CreateInstance(copy.Type)
                    ?? throw new InvalidOperationException($"{copy.Type.FullName} has no parameterless constructor.");
                await scope.ServiceProvider.GetRequiredService<ReplicaValues>().WriteAsync(entity, values, session, cancellationToken);
                if (isNew)
                    await session.StoreAsync(entity, change.Id, cancellationToken);
                try
                {
                    await session.SaveChangesAsync(cancellationToken);
                    return Result(ReplicaOutcome.Applied);
                }
                catch (SparkStoreConcurrencyException) when (attempt < MaxAttempts)
                {
                    // Past the last attempt the owner is told to retry, as for any other passing failure.
                    session.Clear();
                }
            }
        }
        catch (Exception ex) when (ChangeRefusal.IsPermanent(ex, out var reason))
        {
            logger.LogError(ex, "Refused {Collection}/{Id} from {Module}", change.Collection, change.Id, source);
            return Result(ReplicaOutcome.Refused, reason);
        }
        catch (Exception ex)
        {
            ChangeRefusal.IsPermanent(ex, out var reason);
            logger.LogWarning(ex, "Could not apply {Collection}/{Id} from {Module} now", change.Collection, change.Id, source);
            return Result(ReplicaOutcome.Retry, reason);
        }
    }
}

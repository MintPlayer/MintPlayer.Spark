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

    // No antiforgery metadata, as /spark/sync/apply: a module certificate is not an ambient credential.

    [Inject] private readonly ILogger<ReplicationApply> logger;
    [Inject] private readonly IModuleCertificateValidator certificateValidator;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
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
        var httpContext = httpContextAccessor.HttpContext!;
        if (await ModuleCaller.AuthenticateAsync(httpContext, certificateValidator, request.SourceModule, logger) is { } refused)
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

            // A revert answers the write-back in flight, which stays open until its answer is back: it passes over that
            // one, but never over a newer edit queued behind it.
            var pending = (await openMessages.GetAsync<ReplicaWriteBack>(ReplicaWriteBack.Key(source, change.Collection, change.Id), cancellationToken))
                .Where(open => !(change.Reverts && open.IsProcessing))
                .Select(open => open.Message)
                .ToList();
            if (pending.Any(p => p.Change.Kind == ReplicaChangeKind.Delete))
                return Result(ReplicaOutcome.Applied, "This module's delete of the row is on its way.");
            var pendingNames = pending.SelectMany(p => p.Change.Values.Keys).ToHashSet(StringComparer.Ordinal);

            var entity = await session.LoadAsync(copy.Type, change.Id, cancellationToken);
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
            await session.SaveChangesAsync(cancellationToken);
            return Result(ReplicaOutcome.Applied);
        }
        catch (Exception ex) when (ModuleCaller.IsPermanent(ex, out var reason))
        {
            logger.LogError(ex, "Refused {Collection}/{Id} from {Module}", change.Collection, change.Id, source);
            return Result(ReplicaOutcome.Refused, reason);
        }
        catch (Exception ex)
        {
            ModuleCaller.IsPermanent(ex, out var reason);
            logger.LogWarning(ex, "Could not apply {Collection}/{Id} from {Module} now", change.Collection, change.Id, source);
            return Result(ReplicaOutcome.Retry, reason);
        }
    }
}

using System.Text.Json;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Services;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>
/// The owner applying a consumer's write-backs (D12), through its own save pipeline as a <c>Sync</c>: the module's
/// rights, the validation rules and the app's interceptors all apply, and the capture pushes the result on to the
/// other consumers. Each change gets its own answer (fixes F-A). A permanent refusal sends the owner's row back to the
/// consumer over HTTP, ETL pair or not, since a refusal changes nothing ETL would carry.
/// </summary>
[MemberOf<SparkSyncGroup>]
internal sealed partial class SyncApply : IPostEndpoint<WriteBackRequest>
{
    public static string Path => "/apply";

    // ⚠️ Deliberately NO RequireAntiforgeryTokenAttribute: explicit antiforgery metadata runs before authentication and
    // would answer an unauthenticated caller 400 instead of 401/403. A module presents a certificate, which is not an
    // ambient credential, and a browser's ambient credential is checked by SparkAntiforgeryOptions.RequireAntiforgery's
    // default branch without any annotation.

    [Inject] private readonly ILogger<SyncApply> logger;
    [Inject] private readonly IModuleCertificateValidator certificateValidator;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
    [Inject] private readonly IServiceScopeFactory scopeFactory;
    [Inject] private readonly OwnerSources sources;

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure)
    {
        if (failure is not null)
            logger.LogWarning(failure, "Invalid write-back request body");
        return new(Results.BadRequest(new { error = "Invalid request body" }));
    }

    public override async Task<IResult> HandleAsync(WriteBackRequest request, CancellationToken cancellationToken)
    {
        var httpContext = httpContextAccessor.HttpContext!;
        if (await ModuleCaller.AuthenticateAsync(httpContext, certificateValidator, request.RequestingModule, logger) is { } refused)
            return refused;
        if (request.Changes is not { Count: > 0 })
            return Results.BadRequest(new { error = "Request must contain at least one change" });

        var results = new List<ReplicaResult>();
        foreach (var change in request.Changes)
            results.Add(await ApplyAsync(request.RequestingModule!, change, cancellationToken));

        logger.LogInformation("Applied write-backs from {Module}: {Summary}",
            request.RequestingModule, string.Join(", ", results.GroupBy(r => r.Outcome).Select(g => $"{g.Count()} {g.Key}")));
        return Results.Ok(new ReplicaResults { Results = results });
    }

    private async Task<ReplicaResult> ApplyAsync(string consumer, ReplicaChange change, CancellationToken cancellationToken)
    {
        ReplicaResult Result(ReplicaOutcome outcome, string? reason = null)
            => new() { Collection = change.Collection, Id = change.Id, Outcome = outcome, Reason = reason };

        if (sources.Resolve(change.Collection) is not { } sourceType)
            return Result(ReplicaOutcome.Refused, $"This module has no collection '{change.Collection}'.");

        try
        {
            using var scope = scopeFactory.CreateScope();
            var handler = scope.ServiceProvider.GetRequiredService<ISyncActionHandler>();
            var store = scope.ServiceProvider.GetRequiredService<ISparkStore>();

            bool exists;
            using (var check = store.OpenSession())
                exists = await check.ExistsAsync(sourceType, change.Id, cancellationToken);

            if (change.Kind == ReplicaChangeKind.Delete)
            {
                if (exists)
                    await handler.HandleDeleteAsync(change.Collection, change.Id);
                return Result(ReplicaOutcome.Applied);
            }

            // D18: an attribute whose value equals its base was not changed by the consumer; leave the owner's alone.
            var values = change.Values
                .Where(v => change.Base is null || !change.Base.TryGetValue(v.Key, out var before) || before != v.Value)
                .ToDictionary(v => v.Key, v => v.Value, StringComparer.Ordinal);

            if (change.Kind == ReplicaChangeKind.Update && !exists)
                return await RefuseAsync(consumer, change, "The row no longer exists.", cancellationToken);
            if (values.Count == 0)
                return Result(ReplicaOutcome.Applied);

            var data = values.ToDictionary(v => v.Key, v => (object?)Parse(v.Value), StringComparer.Ordinal);
            await handler.HandleSaveAsync(change.Collection, change.Id, data, [.. values.Keys],
                mustExist: change.Kind == ReplicaChangeKind.Update, initiatorId: change.InitiatorId);
            return Result(ReplicaOutcome.Applied);
        }
        catch (Exception ex) when (ModuleCaller.IsPermanent(ex, out var reason))
        {
            logger.LogWarning(ex, "Refused the write-back of {Collection}/{Id} from {Module}", change.Collection, change.Id, consumer);
            return await RefuseAsync(consumer, change, reason, cancellationToken);
        }
        catch (Exception ex)
        {
            ModuleCaller.IsPermanent(ex, out var reason);
            logger.LogWarning(ex, "Could not apply the write-back of {Collection}/{Id} from {Module} now", change.Collection, change.Id, consumer);
            return Result(ReplicaOutcome.Retry, reason);
        }
    }

    /// <summary>A permanent refusal: the consumer's copy goes back to the owner's row, over HTTP (D12).</summary>
    private async Task<ReplicaResult> RefuseAsync(string consumer, ReplicaChange change, string reason, CancellationToken cancellationToken)
    {
        using var scope = scopeFactory.CreateScope();
        await scope.ServiceProvider.GetRequiredService<ReplicaPusher>().PushRowAsync(consumer, change.Collection, change.Id, cancellationToken, reverts: true);
        return new ReplicaResult { Collection = change.Collection, Id = change.Id, Outcome = ReplicaOutcome.Refused, Reason = reason };
    }

    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}

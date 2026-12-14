using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication.Registry;
using MintPlayer.Spark.Replication.Services;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Messages;

/// <summary>
/// Sends a consumer's edit to its owner (D12) and reads the answer per change (fixes F-A). A refusal is final: the
/// copy is marked refused, the app hears of it, and the owner's own row comes back over HTTP. Anything else retries,
/// backing off to the queue's last delay, never dead-lettering (D7).
/// </summary>
[Register(typeof(IRecipient<ReplicaWriteBack>), ServiceLifetime.Scoped)]
internal sealed partial class WriteBackRecipient : IRecipient<ReplicaWriteBack>
{
    [Inject] private readonly ModuleClient client;
    [Inject] private readonly WriteBackRefusals refusals;
    [Inject] private readonly IOptions<SparkReplicationOptions> options;
    [Inject] private readonly IServiceProvider services;
    [Inject] private readonly ILogger<WriteBackRecipient> logger;

    public async Task HandleAsync(ReplicaWriteBack message, CancellationToken cancellationToken = default)
    {
        var change = message.Change;
        var response = await client.PostAsync<WriteBackRequest, ReplicaResults>(
            message.Owner, "/spark/sync/apply",
            new WriteBackRequest { RequestingModule = options.Value.ModuleName, Changes = [change] },
            cancellationToken);
        var result = response.Results.FirstOrDefault()
            ?? throw new InvalidOperationException($"Module '{message.Owner}' answered the write-back of {change.Collection}/{change.Id} without a result.");

        switch (result.Outcome)
        {
            case ReplicaOutcome.Applied:
                await refusals.ClearAsync(change.Collection, change.Id, cancellationToken);
                return;

            case ReplicaOutcome.Refused:
                var reason = result.Reason ?? "The change was refused.";
                logger.LogWarning("Module {Owner} refused the write-back of {Collection}/{Id}: {Reason}", message.Owner, change.Collection, change.Id, reason);
                await refusals.SetAsync(change.Collection, change.Id, new WriteBackRefusal(message.Owner, reason, DateTime.UtcNow), cancellationToken);
                foreach (var handler in services.GetServices<ISparkReplicationEvents>())
                    await handler.OnWriteBackRefusedAsync(new SparkWriteBackRefusal(message.Owner, change.Collection, change.Id, change.InitiatorId, reason), cancellationToken);
                return;

            default:
                throw new InvalidOperationException(
                    $"Module '{message.Owner}' did not apply the write-back of {change.Collection}/{change.Id} yet ({result.Outcome}): {result.Reason}");
        }
    }
}

/// <summary>Sends an owner's change to a consumer fed over HTTP (D2), and the whole row when the consumer lacks it.</summary>
[Register(typeof(IRecipient<ReplicaPush>), ServiceLifetime.Scoped)]
internal sealed partial class PushRecipient : IRecipient<ReplicaPush>
{
    [Inject] private readonly ModuleClient client;
    [Inject] private readonly IReplicationRegistry registry;
    [Inject] private readonly ReplicaPusher pusher;
    [Inject] private readonly IOptions<SparkReplicationOptions> options;
    [Inject] private readonly ILogger<PushRecipient> logger;

    public async Task HandleAsync(ReplicaPush message, CancellationToken cancellationToken = default)
    {
        var change = message.Change;
        if (await registry.FindAsync(message.Consumer, cancellationToken) is null)
        {
            logger.LogWarning("Dropping a change of {Collection}/{Id} for {Consumer}: the module is no longer registered", change.Collection, change.Id, message.Consumer);
            return;
        }
        if (message.WholeRow)
        {
            if (await pusher.ReadRowAsync(message, cancellationToken) is not { } row)
                return;
            change = row;
        }

        var response = await client.PostAsync<PushRequest, ReplicaResults>(
            message.Consumer, "/spark/replication/apply",
            new PushRequest { SourceModule = options.Value.ModuleName, Changes = [change] },
            cancellationToken);
        var result = response.Results.FirstOrDefault()
            ?? throw new InvalidOperationException($"Module '{message.Consumer}' answered the change of {change.Collection}/{change.Id} without a result.");

        switch (result.Outcome)
        {
            case ReplicaOutcome.Applied:
                return;
            case ReplicaOutcome.Missing:
                await pusher.PushRowAsync(message.Consumer, change.Collection, change.Id, cancellationToken);
                return;
            case ReplicaOutcome.Refused:
                logger.LogError("Module {Consumer} refused {Collection}/{Id}: {Reason}", message.Consumer, change.Collection, change.Id, result.Reason);
                return;
            default:
                throw new InvalidOperationException(
                    $"Module '{message.Consumer}' did not apply the change of {change.Collection}/{change.Id} yet: {result.Reason}");
        }
    }
}

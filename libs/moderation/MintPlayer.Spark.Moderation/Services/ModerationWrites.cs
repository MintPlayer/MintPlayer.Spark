using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Moderation.Documents;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>
/// One decision's unit of work: a session of its own (so nothing the request session tracks is saved with it) and the
/// handlers' outbox messages, stored in that session, so a decision and its delivery commit together.
/// </summary>
internal sealed class ModerationWrite(AsyncServiceScope scope, TimeProvider timeProvider) : IAsyncDisposable
{
    private IReadOnlyList<string>? handlers;

    public ISparkSession Session { get; } = Configure(scope.ServiceProvider.GetRequiredService<ISparkSession>());

    private static ISparkSession Configure(ISparkSession session)
    {
        session.OptimisticConcurrency = true;
        session.MaxNumberOfRequests = int.MaxValue;
        return session;
    }

    /// <summary>Stores one message per registered <see cref="IModerationDecisionHandler"/>; the caller saves.</summary>
    public async Task NotifyAsync(string @event, Type documentType, string documentId, bool upheld = false, CancellationToken cancellationToken = default)
    {
        handlers ??= scope.ServiceProvider.GetServices<IModerationDecisionHandler>().Select(h => h.GetType().FullName!).Distinct().ToList();
        if (handlers.Count == 0)
            return;

        // Required at startup by the vote reversal already: AddModeration needs AddMessaging.
        var outbox = scope.ServiceProvider.GetRequiredService<ISparkAfterCommitOutbox>();
        foreach (var handler in handlers)
        {
            await outbox.EnqueueAsync(new SparkAfterCommitWork
            {
                InterceptorType = typeof(ModerationDecisionDelivery).FullName!,
                IsDelete = false,
                Change = new SparkCommittedChange
                {
                    EntityType = documentType.FullName!,
                    Id = documentId,
                    Operation = PersistentObjectOperation.Save,
                    OccurredAt = timeProvider.GetUtcNow(),
                    Facts = new Dictionary<string, string>(StringComparer.Ordinal)
                    {
                        [ModerationDecisionDelivery.EventFact] = @event,
                        [ModerationDecisionDelivery.HandlerFact] = handler,
                        [ModerationDecisionDelivery.UpheldFact] = upheld ? "true" : "false",
                    },
                },
            }, cancellationToken);
        }
    }

    public Task SaveAsync(CancellationToken cancellationToken) => Session.SaveChangesAsync(cancellationToken);

    public ValueTask DisposeAsync() => scope.DisposeAsync();
}

[Register(ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAdd)]
internal sealed partial class ModerationWrites
{
    [Inject] private readonly IServiceScopeFactory scopes;
    [Inject] private readonly TimeProvider timeProvider;

    public ModerationWrite Begin() => new(scopes.CreateAsyncScope(), timeProvider);
}

/// <summary>
/// Delivers a decision to one <see cref="IModerationDecisionHandler"/> (#482's durable after-commit work, so a
/// notification is not lost across a crash). A handler that throws is logged and retried by Messaging.
/// </summary>
internal sealed partial class ModerationDecisionDelivery : IAfterSaveCommitted
{
    public const string EventFact = "Moderation.Event";
    public const string HandlerFact = "Moderation.Handler";
    public const string UpheldFact = "Moderation.Upheld";

    public const string Removed = "removed";
    public const string Reinstated = "reinstated";
    public const string AppealDeclined = "appeal-declined";
    public const string NoticeReceived = "notice-received";
    public const string NoticeDecided = "notice-decided";

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IEnumerable<IModerationDecisionHandler> handlers;
    [Inject] private readonly ILogger<ModerationDecisionDelivery> logger;

    /// <summary>Never part of a save pipeline: its messages are written by the decisions themselves.</summary>
    public bool AppliesTo(Type entityType) => false;

    public async Task OnAfterSaveCommittedAsync(SparkCommittedChange change, CancellationToken cancellationToken)
    {
        if (!change.Facts.TryGetValue(EventFact, out var @event) || !change.Facts.TryGetValue(HandlerFact, out var name))
            return;
        var handler = handlers.FirstOrDefault(h => h.GetType().FullName == name);
        if (handler is null)
        {
            logger.LogWarning("Moderation decision handler {Handler} is no longer registered; {Event} of {Id} was not delivered to it.", name, @event, change.Id);
            return;
        }

        using var session = store.OpenSession();
        try
        {
            if (@event is NoticeReceived or NoticeDecided)
            {
                // Gone: expired, or the database was cleaned.
                if (await session.LoadAsync<ModerationNotice>(change.Id, cancellationToken) is not { } notice)
                    return;
                if (@event == NoticeReceived)
                    await handler.NoticeReceivedAsync(notice, cancellationToken);
                else
                    await handler.NoticeDecidedAsync(notice, change.Facts.GetValueOrDefault(UpheldFact) == "true", cancellationToken);
                return;
            }

            if (await session.LoadAsync<ModerationRemoval>(change.Id, cancellationToken) is not { } removal)
                return;
            if (@event == Removed)
                await handler.RemovedAsync(removal, cancellationToken);
            else if (@event == Reinstated)
                await handler.ReinstatedAsync(removal, cancellationToken);
            else
                await handler.AppealDeclinedAsync(removal, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogError(ex, "Moderation decision handler {Handler} failed on {Event} of {Id}; the decision stands and delivery is retried.", name, @event, change.Id);
            throw;
        }
    }
}

using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Abstractions.Storage;
using Newtonsoft.Json;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Messaging.Services;

[Register(ServiceLifetime.Scoped)]
[Register(typeof(IMessageBus), ServiceLifetime.Scoped, Forward = true)]
[Register(typeof(IMessageOutbox), ServiceLifetime.Scoped, Forward = true)]
internal partial class MessageBus : IMessageBus, IMessageOutbox
{
    /// <summary>
    /// Longest readable prefix kept from a deduplication key. The hash guarantees uniqueness, so the
    /// prefix only has to be long enough for a person reading the database to recognise the key.
    /// </summary>
    internal const int MaxReadableKeyLength = 64;

    [Inject] private readonly ISparkStore documentStore;
    /// <summary>The scope's unit of work: the outbox stores into it, and its owner saves it (#536 D50).</summary>
    [Inject] private readonly ISparkSession scopeSession;
    [Inject] private readonly IOptions<SparkMessagingOptions> options;
    /// <summary>For the coalescer check at publish; optional so a bus built by hand needs none.</summary>
    [Inject] private readonly IServiceProvider? serviceProvider = null;

    private SparkMessagingOptions Options => options.Value;

    public Task BroadcastAsync<TMessage>(TMessage message, CancellationToken cancellationToken = default)
        => BroadcastAsync(message, new BroadcastOptions(), cancellationToken);

    public Task DelayBroadcastAsync<TMessage>(TMessage message, TimeSpan delay, CancellationToken cancellationToken = default)
        => BroadcastAsync(message, new BroadcastOptions { Delay = delay }, cancellationToken);

    public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(deduplicationKey))
            throw new ArgumentException("A deduplication key is required.", nameof(deduplicationKey));

        return BroadcastAsync(message, new BroadcastOptions { DeduplicationKey = deduplicationKey }, cancellationToken);
    }

    public Task BroadcastOnceAsync<TMessage>(TMessage message, string deduplicationKey, BroadcastOptions broadcastOptions, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(broadcastOptions);
        if (string.IsNullOrWhiteSpace(deduplicationKey))
            throw new ArgumentException("A deduplication key is required.", nameof(deduplicationKey));

        return BroadcastAsync(message, broadcastOptions with { DeduplicationKey = deduplicationKey }, cancellationToken);
    }

    public async Task BroadcastAsync<TMessage>(TMessage message, BroadcastOptions broadcastOptions, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(broadcastOptions);
        if (broadcastOptions.DeduplicationKey is { } key && string.IsNullOrWhiteSpace(key))
            throw new ArgumentException("A deduplication key must not be blank.", nameof(broadcastOptions));

        var messageType = typeof(TMessage);
        var sparkMessage = CreateMessage(message, broadcastOptions);

        // Its own unit of work: a broadcast commits now, whatever the caller saves or drops (EnqueueAsync is the one that
        // rides the caller's save), and the deduplication's optimistic concurrency stays out of the request session.
        using var session = documentStore.OpenSession();

        if (broadcastOptions.DeduplicationKey is not { } deduplicationKey)
        {
            await session.StoreAsync(sparkMessage, cancellationToken);
            await session.SaveChangesAsync(cancellationToken);
            return;
        }

        // The key goes in the document id, so the database enforces uniqueness.
        var id = DeduplicationId(messageType, deduplicationKey);

        if (await session.ExistsAsync(typeof(SparkMessage), id, cancellationToken))
            return;

        // An empty expected version plus optimistic concurrency means "create only": if another host
        // stored the same key between the check above and this save, the save fails rather than
        // overwriting — which matters because the existing document may already be mid-flight, and
        // overwriting it would reset a message someone is processing back to Pending.
        session.OptimisticConcurrency = true;
        await session.StoreAsync(sparkMessage, string.Empty, id, cancellationToken);

        try
        {
            await session.SaveChangesAsync(cancellationToken);
        }
        catch (SparkStoreConcurrencyException)
        {
            // Already enqueued by a concurrent caller. That is the requested behaviour.
        }
    }

    public async Task EnqueueAsync<TMessage>(TMessage message, BroadcastOptions? broadcastOptions = null, CancellationToken cancellationToken = default)
    {
        broadcastOptions ??= new BroadcastOptions();

        // Never the deduplication path: it turns on optimistic concurrency for the whole session, so a
        // duplicate would roll back the caller's own write along with the message (#467, S13).
        if (broadcastOptions.DeduplicationKey is not null)
            throw new ArgumentException(
                "EnqueueAsync stores into the scope's session and cannot deduplicate; use BroadcastOnceAsync.", nameof(broadcastOptions));

        // A fresh id: no existing document can be overwritten, and nothing about the session changes.
        await scopeSession.StoreAsync(CreateMessage(message, broadcastOptions), $"SparkMessages/{Guid.NewGuid():N}", cancellationToken);
    }

    private SparkMessage CreateMessage<TMessage>(TMessage message, BroadcastOptions broadcastOptions)
    {
        var messageType = typeof(TMessage);
        if (broadcastOptions.CoalesceKey is { } coalesceKey)
        {
            if (string.IsNullOrWhiteSpace(coalesceKey))
                throw new ArgumentException("A coalesce key must not be blank.", nameof(broadcastOptions));
            if (broadcastOptions.DeduplicationKey is not null)
                throw new ArgumentException("A message cannot have both a deduplication key and a coalesce key.", nameof(broadcastOptions));
            // Checked here, where the publisher can still fix it, rather than when the message is handled.
            if (serviceProvider is not null && serviceProvider.GetService(typeof(IMessageCoalescer<TMessage>)) is null)
                throw new InvalidOperationException(
                    $"{messageType.Name} is published with a coalesce key, but no IMessageCoalescer<{messageType.Name}> is registered.");
        }

        var queueName = ResolveQueue(messageType, broadcastOptions.Queue);
        var queueOptions = Options.QueueOptionsFor(queueName);
        var now = DateTime.UtcNow;

        return new SparkMessage
        {
            QueueName = queueName,
            MessageType = messageType.AssemblyQualifiedName!,
            PayloadJson = JsonConvert.SerializeObject(message),
            CoalesceKey = broadcastOptions.CoalesceKey,
            CreatedAtUtc = now,
            NextAttemptAtUtc = broadcastOptions.Delay is { } delay ? now + delay : null,
            Priority = (int)Options.PriorityFor(queueName),
            Expedite = broadcastOptions.Expedite,
            AttemptCount = 0,
            MaxAttempts = broadcastOptions.MaxAttempts ?? queueOptions?.MaxAttempts ?? Options.MaxAttempts,
            Status = EMessageStatus.Pending,
            ExpiresAtUtc = broadcastOptions.ExpiresAtUtc,
            ScrubPayloadOnTerminal = broadcastOptions.ScrubPayloadOnTerminal,
        };
    }

    /// <summary>
    /// The document id for a deduplicated message: <c>SparkMessages/{readable}.{hash}</c>.
    /// <para>
    /// It used to be <c>SparkMessages/{sanitized key}</c>, which collided in three ways: every
    /// character an id cannot hold became <c>_</c> (so <c>a:b</c>, <c>a/b</c> and <c>a_b</c> were one
    /// key); RavenDB ids are case-insensitive (so <c>Abc</c> and <c>abc</c> were one key); and the id
    /// carried no message type (so two message types using the same delivery id suppressed each
    /// other — which is why CodeCoverage had to prefix its automation key by hand). The hash covers
    /// the versionless message type and the exact key, so all three are distinct now; the readable
    /// prefix is kept so the database stays legible.
    /// </para>
    /// </summary>
    internal static string DeduplicationId(Type messageType, string deduplicationKey)
    {
        // Versionless on purpose: the assembly-qualified name changes with every package version, and
        // a deploy between a delivery and its redelivery must not defeat the deduplication.
        var typeName = QueueNames.Derive(messageType);
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{typeName}\n{deduplicationKey}"));
        var readable = Sanitize(deduplicationKey.Length > MaxReadableKeyLength
            ? deduplicationKey[..MaxReadableKeyLength]
            : deduplicationKey);
        return $"SparkMessages/{readable}.{Convert.ToHexStringLower(hash, 0, 16)}";
    }

    /// <summary>
    /// The queue a publish lands on. An override must be a declared queue: a message on a queue no
    /// consumer knows about is never handled (the reason the old <c>BroadcastAsync(message, queue)</c>
    /// overload was deleted), and declaring it is what gives it a worker in per-queue mode.
    /// </summary>
    private string ResolveQueue(Type messageType, string? queueOverride)
    {
        var declared = QueueNames.ForMessageType(messageType);
        if (queueOverride is null || queueOverride == declared)
            return declared;

        if (!QueueNames.IsValid(queueOverride))
            throw new ArgumentException(
                $"Invalid Spark message queue name '{queueOverride}'. Queue names must match [A-Za-z0-9._+`-]+.",
                nameof(queueOverride));

        if (Options.IsDynamicQueue(queueOverride))
        {
            if (Options.SubscriptionMode == ESubscriptionMode.SubscriptionPerQueue && !Options.Queues.ContainsKey(queueOverride))
                throw new InvalidOperationException(
                    $"BroadcastOptions.Queue '{queueOverride}' is a dynamic queue, which only the single subscription handles. "
                    + "Declare it under Spark:Messaging:Queues, or use SubscriptionMode SingleSubscription.");
            return queueOverride;
        }

        if (!Options.Queues.ContainsKey(queueOverride))
            throw new InvalidOperationException(
                $"BroadcastOptions.Queue '{queueOverride}' is not a declared queue. Declare it under "
                + $"Spark:Messaging:Queues:{queueOverride} (or SparkMessagingOptions.Queues in code) so a "
                + "consumer exists for it.");

        return queueOverride;
    }

    private static string Sanitize(string key)
        => string.Create(key.Length, key, static (span, source) =>
        {
            for (var i = 0; i < source.Length; i++)
            {
                var c = source[i];
                span[i] = char.IsAsciiLetterOrDigit(c) || c is '-' or '_' ? c : '_';
            }
        });
}

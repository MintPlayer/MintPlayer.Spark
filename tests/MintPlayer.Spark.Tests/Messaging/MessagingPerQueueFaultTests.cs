using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800 M3: the per-queue worker (<see cref="ESubscriptionMode.SubscriptionPerQueue"/>).
/// <list type="bullet">
/// <item>D5: a failure outside the handlers, once the message is claimed, is logged and leaves the claim to the sweeper;
/// the next message of the queue still runs (F8). The single-subscription pump already did this.</item>
/// <item>D9: the legacy cleanup does not run in this mode, whose live subscriptions carry the very names it deletes
/// (F7).</item>
/// </list>
/// </summary>
public class MessagingPerQueueFaultTests : MessagingTestDriver
{
    private const string Queue = "perqueue-fault";
    private const string WorkerSubscription = "SparkMessaging-" + Queue;
    private static readonly TimeSpan PollTimeout = TimeSpan.FromSeconds(30);

    [MessageQueue(Queue)]
    public sealed class Ping
    {
        public int Number { get; set; }
    }

    public sealed class PingRecipient : IRecipient<Ping>
    {
        public ConcurrentQueue<int> Seen { get; } = new();

        public Task HandleAsync(Ping message, CancellationToken cancellationToken)
        {
            Seen.Enqueue(message.Number);
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task A_store_failure_after_the_claim_is_logged_and_the_next_message_of_the_queue_still_runs()
    {
        var recipient = new PingRecipient();
        var faults = new SessionFaults(Store);
        var subscriptions = new WatchedSubscriptions(Subscriptions);
        await using var provider = NewServices(faults, subscriptions, recipient).BuildServiceProvider();
        var manager = Manager(provider);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(() => manager.IsLeader, "the manager to lead", PollTimeout);

            // The worker loads a message to claim it; the processor loads it again to run it. From that second load on,
            // the message's sessions fail: after the claim, outside every handler.
            faults.BreakSessionsLoading(id: null, fromLoad: 2);
            await Bus().BroadcastAsync(new Ping { Number = 1 });
            await Bus().BroadcastAsync(new Ping { Number = 2 });

            await AsyncWait.UntilAsync(
                () => recipient.Seen.Contains(2),
                "the second message of the queue to be handled",
                PollTimeout * 2);

            faults.Failed.Should().NotBeEmpty("the first message's run must have hit the injected failure");
            subscriptions.Retries.Should().Be(0,
                "the worker catches a failure after the claim per message; it must not fail the batch, which stalls the queue for RetryDelay");
            recipient.Seen.Should().NotContain(1, "the first message's run failed before its handler; its claim lapses for the sweeper");
        }
        finally
        {
            faults.Heal();
            await manager.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task Starting_in_per_queue_mode_deletes_no_subscription()
    {
        // As if another host already led: its worker's subscription exists before this host starts.
        await Subscriptions.EnsureAsync(new SparkSubscriptionDefinition<SparkMessage>(WorkerSubscription));
        var recipient = new PingRecipient();
        var subscriptions = new WatchedSubscriptions(Subscriptions);
        await using var provider = NewServices(new SessionFaults(Store), subscriptions, recipient).BuildServiceProvider();
        var manager = Manager(provider);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => manager.ExecuteTask!.IsCompleted || manager.IsLeader && subscriptions.IsRunning(WorkerSubscription),
                "the manager to lead with the queue's worker running",
                PollTimeout);

            subscriptions.Deleted.Should().BeEmpty(
                "in per-queue mode the names the legacy cleanup deletes are the live ones: a starting standby deleted its leader's");
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    // --- Harness --------------------------------------------------------------

    private IServiceCollection NewServices(SessionFaults faults, WatchedSubscriptions subscriptions, PingRecipient recipient)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        AddStore(services);
        // After the store's own registrations, so messaging is given these.
        services.AddSingleton<ISparkStore>(faults);
        services.AddSingleton<ISparkSubscriptions>(subscriptions);
        services.AddSparkMessaging(o =>
        {
            o.SubscriptionMode = ESubscriptionMode.SubscriptionPerQueue;
            o.FallbackPollInterval = TimeSpan.FromSeconds(1);
            o.ClaimTtl = TimeSpan.FromMinutes(2);
        });
        services.AddSingleton<IRecipient<Ping>>(recipient);
        return services;
    }

    private static MessageSubscriptionManager Manager(IServiceProvider provider)
        => provider.GetServices<IHostedService>().OfType<MessageSubscriptionManager>().Single();

    private MessageBus Bus()
        => new(Store, NSubstitute.Substitute.For<ISparkSession>(), Options.Create(new SparkMessagingOptions()));

    /// <summary>Passes every call through; records deletions, the runs in progress, and each retry a run reports.</summary>
    private sealed class WatchedSubscriptions(ISparkSubscriptions inner) : ISparkSubscriptions
    {
        private readonly ConcurrentDictionary<string, int> running = new(StringComparer.Ordinal);
        private readonly ConcurrentQueue<string> deleted = new();
        private int retries;

        public IReadOnlyCollection<string> Deleted => deleted;

        public int Retries => Volatile.Read(ref retries);

        public bool IsRunning(string name) => running.GetValueOrDefault(name) > 0;

        public Task EnsureAsync<T>(SparkSubscriptionDefinition<T> definition, CancellationToken cancellationToken = default) where T : class
            => inner.EnsureAsync(definition, cancellationToken);

        public async Task RunAsync<T>(SparkSubscriptionDefinition<T> definition, SparkSubscriptionRunOptions options,
            Func<SparkSubscriptionBatch<T>, CancellationToken, Task> handler, CancellationToken cancellationToken) where T : class
        {
            var watched = options with
            {
                OnRetry = ex =>
                {
                    Interlocked.Increment(ref retries);
                    options.OnRetry?.Invoke(ex);
                },
            };

            running.AddOrUpdate(definition.Name, 1, (_, count) => count + 1);
            try
            {
                await inner.RunAsync(definition, watched, handler, cancellationToken);
            }
            finally
            {
                running.AddOrUpdate(definition.Name, 0, (_, count) => count - 1);
            }
        }

        public Task<IReadOnlyList<string>> GetNamesAsync(CancellationToken cancellationToken = default) => inner.GetNamesAsync(cancellationToken);

        public Task DeleteAsync(string name, CancellationToken cancellationToken = default)
        {
            deleted.Enqueue(name);
            return inner.DeleteAsync(name, cancellationToken);
        }
    }
}

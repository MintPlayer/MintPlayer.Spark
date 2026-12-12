using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800 D4: the manager supervises what it starts. The feeder, and in per-queue mode each worker, is a subscription worker
/// the manager starts itself, not a hosted service, so nobody used to look at it again: a feeder that ended left a leader
/// that fed nothing, renewing its lease so that no standby could take over (F5, F6).
/// <para>
/// What ends one here is the store's "cannot run" answer from <see cref="ISparkSubscriptions.RunAsync"/>, a
/// <see cref="SparkSubscriptionException"/> such as "was deleted": the worker logs it and returns, which is how a
/// subscription worker ends on every store.
/// </para>
/// </summary>
public class MessagingFeederSupervisionTests : MessagingTestDriver
{
    private static readonly TimeSpan PollTimeout = TimeSpan.FromSeconds(30);

    [MessageQueue("supervision-a")]
    public sealed class PingA
    {
        public int Number { get; set; }
    }

    [MessageQueue("supervision-b")]
    public sealed class PingB
    {
        public int Number { get; set; }
    }

    public sealed class Recipient : IRecipient<PingA>, IRecipient<PingB>
    {
        public ConcurrentQueue<string> Seen { get; } = new();

        public Task HandleAsync(PingA message, CancellationToken cancellationToken)
        {
            Seen.Enqueue($"a{message.Number}");
            return Task.CompletedTask;
        }

        public Task HandleAsync(PingB message, CancellationToken cancellationToken)
        {
            Seen.Enqueue($"b{message.Number}");
            return Task.CompletedTask;
        }
    }

    [Theory]
    [InlineData(ESubscriptionMode.SingleSubscription)]
    [InlineData(ESubscriptionMode.SubscriptionPerQueue)]
    public async Task A_subscription_that_ends_while_leading_is_replaced_in_place_and_messages_flow_again(ESubscriptionMode mode)
    {
        // The feeder, or the worker of queue "supervision-a": a per-queue host runs messaging's own queues as well.
        var target = mode == ESubscriptionMode.SingleSubscription ? MessageFeeder.SubscriptionNameConstant : "SparkMessaging-supervision-a";
        var subscriptions = new EndingSubscriptions(Subscriptions, target, endings: 1);
        var lease = new CountingLease(AtomicValues);
        var recipient = new Recipient();
        await using var provider = NewServices(mode, subscriptions, lease, recipient).BuildServiceProvider();
        var manager = Manager(provider);
        manager.RestartDelay = TimeSpan.FromSeconds(1);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => manager.ExecuteTask!.IsCompleted || subscriptions.Endings == 1 && subscriptions.EndedRunAgain,
                "the ended subscription to be replaced and run again",
                PollTimeout);

            LoopEnd(manager).Should().BeNull("supervision runs inside the lease loop and never ends it");
            lease.Releases.Should().Be(0, "a single ending is replaced in place: the lease is kept, and nothing else stops");

            await Bus().BroadcastAsync(new PingA { Number = 1 });
            await Bus().BroadcastAsync(new PingB { Number = 1 });
            await AsyncWait.UntilAsync(
                () => recipient.Seen.Contains("a1") && recipient.Seen.Contains("b1"),
                "both messages published after the replacement to be handled",
                PollTimeout);
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task A_subscription_whose_third_restart_in_a_row_ends_too_releases_the_lease_and_messaging_starts_afresh()
    {
        // The first run and three replacements end: the third failed restart escalates (D4.2).
        var subscriptions = new EndingSubscriptions(Subscriptions, MessageFeeder.SubscriptionNameConstant, endings: 4);
        var lease = new CountingLease(AtomicValues);
        var recipient = new Recipient();
        await using var provider = NewServices(ESubscriptionMode.SingleSubscription, subscriptions, lease, recipient).BuildServiceProvider();
        var manager = Manager(provider);
        manager.RestartDelay = TimeSpan.FromSeconds(1);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => manager.ExecuteTask!.IsCompleted || subscriptions.Endings == 4 && subscriptions.EndedRunAgain && manager.IsLeader,
                "the third failed restart to release the lease and messaging to start afresh",
                PollTimeout * 2);

            LoopEnd(manager).Should().BeNull("supervision runs inside the lease loop and never ends it");
            lease.Releases.Should().Be(1, "the third failed restart in a row escalates: a full teardown that releases the lease");

            await Bus().BroadcastAsync(new PingA { Number = 2 });
            await AsyncWait.UntilAsync(
                () => recipient.Seen.Contains("a2"),
                "the message published after the fresh start to be handled",
                PollTimeout);
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    /// <summary>
    /// #800 D13: a subscription the store refuses at its first start (a licence cap, a missing database, a filter it
    /// cannot translate) is wrong code or configuration. Restarting it cannot help, so the manager does not enter D4's
    /// restart loop: it tears messaging down, releases the lease, and lets the refusal stop the host.
    /// </summary>
    [Theory]
    [InlineData(ESubscriptionMode.SingleSubscription)]
    [InlineData(ESubscriptionMode.SubscriptionPerQueue)]
    public async Task A_subscription_the_store_refuses_at_its_first_start_stops_the_host(ESubscriptionMode mode)
    {
        var target = mode == ESubscriptionMode.SingleSubscription ? MessageFeeder.SubscriptionNameConstant : "SparkMessaging-supervision-a";
        var subscriptions = new EndingSubscriptions(Subscriptions, target, endings: 0) { RefuseEnsure = true };
        var lease = new CountingLease(AtomicValues);
        await using var provider = NewServices(mode, subscriptions, lease, new Recipient()).BuildServiceProvider();
        var manager = Manager(provider);
        manager.RestartDelay = TimeSpan.FromSeconds(1);

        try
        {
            await manager.StartAsync(CancellationToken.None);
        }
        catch (SparkSubscriptionException)
        {
            // The loop failed before its first await: StartAsync throws the fault itself. ExecuteTask holds it as well.
        }

        try
        {
            await AsyncWait.UntilAsync(() => manager.ExecuteTask is { IsCompleted: true }, "the refusal to end the lease loop", PollTimeout);

            manager.ExecuteTask!.IsFaulted.Should().BeTrue(LoopEnd(manager));
            manager.ExecuteTask.Exception!.InnerException.Should().BeOfType<SparkSubscriptionException>("the host stops on the store's own answer");
            subscriptions.EnsureCalls.Should().Be(1, "a refusal is not retried");
            lease.Releases.Should().Be(1, "messaging is torn down, and its lease released, before the host stops");
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    // --- Harness --------------------------------------------------------------

    private IServiceCollection NewServices(ESubscriptionMode mode, EndingSubscriptions subscriptions, CountingLease lease, Recipient recipient)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        AddStore(services);
        // After the store's own registrations, so the manager is given these.
        services.AddSingleton<ISparkSubscriptions>(subscriptions);
        services.AddSingleton<ISparkAtomicValues>(lease);
        services.AddSparkMessaging(o =>
        {
            o.SubscriptionMode = mode;
            o.FallbackPollInterval = TimeSpan.FromSeconds(1);
            o.ClaimTtl = TimeSpan.FromMinutes(2);
        });
        services.AddSingleton<IRecipient<PingA>>(recipient);
        services.AddSingleton<IRecipient<PingB>>(recipient);
        return services;
    }

    private static MessageSubscriptionManager Manager(IServiceProvider provider)
        => provider.GetServices<IHostedService>().OfType<MessageSubscriptionManager>().Single();

    private MessageBus Bus()
        => new(Store, NSubstitute.Substitute.For<ISparkSession>(), Options.Create(new SparkMessagingOptions()));

    /// <summary>How the lease loop ended, or <see langword="null"/> while it still runs.</summary>
    private static string? LoopEnd(MessageSubscriptionManager manager)
        => manager.ExecuteTask is { IsCompleted: true } loop
            ? $"the lease loop ended ({loop.Status}): {loop.Exception?.GetBaseException()}"
            : null;

    /// <summary>
    /// Passes every call through, except that the first <c>endings</c> runs of the <c>target</c> subscription answer
    /// "cannot run" at once, as a store does for a subscription deleted under its worker.
    /// </summary>
    private sealed class EndingSubscriptions(ISparkSubscriptions inner, string target, int endings) : ISparkSubscriptions
    {
        private readonly ConcurrentDictionary<string, int> running = new(StringComparer.Ordinal);
        private int runs;
        private int ensureCalls;

        public int Endings => Math.Min(Volatile.Read(ref runs), endings);

        /// <summary>Whether <c>EnsureAsync</c> of the target answers with the store's refusal (#800 D13).</summary>
        public bool RefuseEnsure { get; init; }

        /// <summary>How often <c>EnsureAsync</c> was called for the target.</summary>
        public int EnsureCalls => Volatile.Read(ref ensureCalls);

        /// <summary>
        /// Whether the target runs again. By name: messaging has queues of its own, so a count of running subscriptions
        /// says nothing about the one that ended.
        /// </summary>
        public bool EndedRunAgain => running.GetValueOrDefault(target) > 0;

        public Task EnsureAsync<T>(SparkSubscriptionDefinition<T> definition, CancellationToken cancellationToken = default) where T : class
        {
            if (definition.Name != target)
                return inner.EnsureAsync(definition, cancellationToken);
            Interlocked.Increment(ref ensureCalls);
            return RefuseEnsure
                ? throw new SparkSubscriptionException($"Subscription '{definition.Name}' cannot be created: refused. (Injected by #800's test.)")
                : inner.EnsureAsync(definition, cancellationToken);
        }

        public async Task RunAsync<T>(SparkSubscriptionDefinition<T> definition, SparkSubscriptionRunOptions options,
            Func<SparkSubscriptionBatch<T>, CancellationToken, Task> handler, CancellationToken cancellationToken) where T : class
        {
            if (definition.Name == target && Interlocked.Increment(ref runs) <= endings)
                throw new SparkSubscriptionException($"Subscription '{definition.Name}' was deleted. (Injected by #800's test.)");

            running.AddOrUpdate(definition.Name, 1, (_, count) => count + 1);
            try
            {
                await inner.RunAsync(definition, options, handler, cancellationToken);
            }
            finally
            {
                running.AddOrUpdate(definition.Name, 0, (_, count) => count - 1);
            }
        }

        public Task<IReadOnlyList<string>> GetNamesAsync(CancellationToken cancellationToken = default) => inner.GetNamesAsync(cancellationToken);

        public Task DeleteAsync(string name, CancellationToken cancellationToken = default) => inner.DeleteAsync(name, cancellationToken);
    }

    /// <summary>Passes every call through and counts the messaging lease's successful releases.</summary>
    private sealed class CountingLease(ISparkAtomicValues inner) : ISparkAtomicValues
    {
        private const string LeaseKey = "spark/messaging/lease";
        private int releases;

        public int Releases => Volatile.Read(ref releases);

        public Task<SparkAtomicValue?> GetAsync(string key, CancellationToken cancellationToken = default) => inner.GetAsync(key, cancellationToken);

        public Task<SparkAtomicValue?> TryPutAsync(string key, string value, long expectedVersion, CancellationToken cancellationToken = default)
            => inner.TryPutAsync(key, value, expectedVersion, cancellationToken);

        public async Task<bool> TryDeleteAsync(string key, long expectedVersion, CancellationToken cancellationToken = default)
        {
            var deleted = await inner.TryDeleteAsync(key, expectedVersion, cancellationToken);
            if (deleted && key == LeaseKey)
                Interlocked.Increment(ref releases);
            return deleted;
        }
    }
}

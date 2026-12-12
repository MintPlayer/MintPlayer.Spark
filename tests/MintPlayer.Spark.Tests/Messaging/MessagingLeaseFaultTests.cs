using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800: a store error on the messaging lease is not fatal. One RavenDB 500 while the lease was renewed escaped
/// <see cref="MessageSubscriptionManager"/>'s loop, and .NET's default <c>BackgroundServiceExceptionBehavior.StopHost</c>
/// stopped the whole app. When renewing, a failed read counts as "not renewed": messaging is torn down as it is after an
/// eviction, and the next round takes the lease again. When acquiring, it counts as "not acquired": the host stays on
/// standby (PRD <c>docs/messaging_exception_immunity_PRD.md</c> D2).
/// <para>
/// Each case watches <see cref="BackgroundService.ExecuteTask"/>. Outside a host nothing stops, so an escaped exception
/// shows up as the loop's task completing, faulted.
/// </para>
/// </summary>
public class MessagingLeaseFaultTests : MessagingTestDriver
{
    private static readonly TimeSpan PollTimeout = TimeSpan.FromSeconds(30);

    [MessageQueue("lease-fault")]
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
    public async Task A_store_error_while_acquiring_the_lease_keeps_the_host_on_standby_and_the_next_round_acquires()
    {
        var lease = new FailingLeaseRead(AtomicValues);
        lease.Arm(); // The first read of the lease, the acquire's, fails.
        await using var provider = NewServices(lease, new PingRecipient()).BuildServiceProvider();
        var manager = Manager(provider);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => manager.IsLeader || manager.ExecuteTask!.IsCompleted,
                "the manager to take the lease, or its loop to end",
                MessagingLeaseManager.StandbyPollInterval * 3);

            lease.Failures.Should().Be(1, "the acquire's read of the lease failed once");
            LoopEnd(manager).Should().BeNull("a failed lease read is not fatal: the loop stays on standby and tries again");
            manager.IsLeader.Should().BeTrue("the next round acquires the lease");
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task A_store_error_while_renewing_the_lease_tears_messaging_down_and_takes_the_lease_again()
    {
        var lease = new FailingLeaseRead(AtomicValues);
        var recipient = new PingRecipient();
        await using var provider = NewServices(lease, recipient).BuildServiceProvider();
        var manager = Manager(provider);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(() => manager.IsLeader, "the manager to take the lease", PollTimeout);
            var first = manager.Feeder;
            first.Should().NotBeNull("a leader in SingleSubscription mode runs a feeder");

            lease.Arm(); // The next read of the lease is the renewal's, due within RenewInterval.
            await AsyncWait.UntilAsync(
                () => manager.ExecuteTask!.IsCompleted
                    || lease.Failures == 1 && manager.IsLeader && manager.Feeder is { } feeder && !ReferenceEquals(feeder, first),
                "the failed renewal to tear messaging down and the manager to take the lease again, or its loop to end",
                MessagingLeaseManager.RenewInterval * 3);

            LoopEnd(manager).Should().BeNull("a failed renewal counts as 'not renewed': tear down, then acquire again");

            // The positive, not only "nothing crashed": messaging works again behind the new lease.
            await Bus().BroadcastAsync(new Ping { Number = 1 });
            await AsyncWait.UntilAsync(
                () => recipient.Seen.Contains(1),
                "the message published after the recovery to be handled",
                PollTimeout);
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task An_unexpected_error_while_starting_messaging_is_retried_and_the_host_leads_again()
    {
        // D3, the last line: something no lease answer covers. Building the feeder's logger throws once, inside
        // StartMessagingAsync, after the lease was taken.
        var recipient = new PingRecipient();
        var failing = new FailingLoggerProvider(typeof(MessageFeeder).FullName!);
        var services = NewServices(new FailingLeaseRead(AtomicValues), recipient);
        services.AddLogging(b => b.AddProvider(failing));
        await using var provider = services.BuildServiceProvider();
        var manager = Manager(provider);

        await manager.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => manager.ExecuteTask!.IsCompleted || failing.Failures == 1 && manager.IsLeader && manager.Feeder is not null,
                "the manager to lead with a feeder after the failed start, or its loop to end",
                PollTimeout);

            LoopEnd(manager).Should().BeNull("an unexpected error in a round tears down and tries again; it never ends the loop");

            await Bus().BroadcastAsync(new Ping { Number = 2 });
            await AsyncWait.UntilAsync(
                () => recipient.Seen.Contains(2),
                "the message published after the recovery to be handled",
                PollTimeout);
        }
        finally
        {
            await manager.StopAsync(CancellationToken.None);
        }
    }

    // --- Harness --------------------------------------------------------------

    private IServiceCollection NewServices(FailingLeaseRead lease, PingRecipient recipient)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        AddStore(services);
        // After the store's own registration, so the lease manager is given the failing one.
        services.AddSingleton<ISparkAtomicValues>(lease);
        services.AddSparkMessaging(o =>
        {
            o.FallbackPollInterval = TimeSpan.FromSeconds(1);
            o.ClaimTtl = TimeSpan.FromMinutes(2);
        });
        // A queue with a recipient: with none, the manager returns before its lease loop.
        services.AddSingleton<IRecipient<Ping>>(recipient);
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

    /// <summary>Throws once when a logger of <paramref name="category"/> is first created; a null logger otherwise.</summary>
    private sealed class FailingLoggerProvider(string category) : ILoggerProvider
    {
        private int failures;

        public int Failures => Volatile.Read(ref failures);

        public ILogger CreateLogger(string categoryName)
        {
            if (categoryName == category && Interlocked.CompareExchange(ref failures, 1, 0) == 0)
                throw new InvalidOperationException("Injected by #800's test: the feeder's logger could not be created.");
            return NullLogger.Instance;
        }

        public void Dispose()
        {
        }
    }

    /// <summary>
    /// Passes every call through. Once <see cref="Arm"/>ed, the next read of the messaging lease throws what RavenDB's
    /// client threw in #800, when the server answered a 500 with an empty body. Other keys (claims, cron) are untouched.
    /// </summary>
    private sealed class FailingLeaseRead(ISparkAtomicValues inner) : ISparkAtomicValues
    {
        private const string LeaseKey = "spark/messaging/lease";
        private int armed;
        private int failures;

        public int Failures => Volatile.Read(ref failures);

        public void Arm() => Volatile.Write(ref armed, 1);

        public async Task<SparkAtomicValue?> GetAsync(string key, CancellationToken cancellationToken = default)
        {
            if (key == LeaseKey && Interlocked.Exchange(ref armed, 0) == 1)
            {
                Interlocked.Increment(ref failures);
                throw new InvalidOperationException("Cannot parse the 'InternalServerError' response. (Injected by #800's test.)");
            }

            return await inner.GetAsync(key, cancellationToken);
        }

        public Task<SparkAtomicValue?> TryPutAsync(string key, string value, long expectedVersion, CancellationToken cancellationToken = default)
            => inner.TryPutAsync(key, value, expectedVersion, cancellationToken);

        public Task<bool> TryDeleteAsync(string key, long expectedVersion, CancellationToken cancellationToken = default)
            => inner.TryDeleteAsync(key, expectedVersion, cancellationToken);
    }
}

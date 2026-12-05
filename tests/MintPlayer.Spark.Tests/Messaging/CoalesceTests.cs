using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #766 D7 (spike R2): messages that share a coalesce key are merged, in queue order, into the one about to be handled,
/// on every store <c>SPARK_TEST_DATABASE</c> picks. A burst is handled once, and a failed message is folded into the next
/// one of its key instead of being retried after it, so an older payload is never applied after a newer one.
/// </summary>
public class CoalesceTests : SparkTestDriver
{
    private const string Queue = "coalesce-tests";

    public sealed class CoalesceContext : SparkContext;

    [MessageQueue(Queue)]
    public sealed class Delta
    {
        public List<string> Parts { get; set; } = [];
    }

    /// <summary>A message without a key, which holds the lane until the test lets it go.</summary>
    [MessageQueue(Queue)]
    public sealed class Blocker
    {
        public string Name { get; set; } = "";
    }

    public sealed class DeltaCoalescer : IMessageCoalescer<Delta>
    {
        public Delta Merge(Delta older, Delta newer) => new() { Parts = [.. older.Parts, .. newer.Parts] };
    }

    public sealed class Recorded
    {
        public ConcurrentQueue<string> Calls { get; } = new();
        public TaskCompletionSource BlockerStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ReleaseBlocker { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    public sealed class DeltaRecipient(Recorded recorded) : IRecipient<Delta>
    {
        public Task HandleAsync(Delta message, CancellationToken cancellationToken = default)
        {
            var call = string.Join("+", message.Parts);
            recorded.Calls.Enqueue(call);
            // A message made of nothing but "fail" fails; once merged with a later one it goes through.
            if (call == "fail")
                throw new InvalidOperationException("Fails on purpose.");
            return Task.CompletedTask;
        }
    }

    public sealed class BlockerRecipient(Recorded recorded) : IRecipient<Blocker>
    {
        public async Task HandleAsync(Blocker message, CancellationToken cancellationToken = default)
        {
            recorded.BlockerStarted.TrySetResult();
            await recorded.ReleaseBlocker.Task.WaitAsync(cancellationToken);
        }
    }

    private SparkEndpointFactory<CoalesceContext> NewHost(Recorded recorded, TimeSpan backoff) => new(
        Database,
        [],
        configureServices: services =>
        {
            services.AddSingleton(recorded);
            services.AddScoped<IRecipient<Delta>, DeltaRecipient>();
            services.AddScoped<IRecipient<Blocker>, BlockerRecipient>();
            services.AddSingleton<IMessageCoalescer<Delta>, DeltaCoalescer>();
        },
        configureSpark: spark => spark.AddMessaging(o =>
        {
            o.FallbackPollInterval = TimeSpan.FromMilliseconds(500);
            o.BackoffDelays = [backoff];
        }));

    private static async Task<IReadOnlyList<SparkMessage>> MessagesAsync(SparkEndpointFactory<CoalesceContext> host)
    {
        using var session = host.GetService<ISparkStore>().OpenSession();
        return await session.ToListAsync(session.Query<SparkMessage>());
    }

    private static async Task PublishAsync(SparkEndpointFactory<CoalesceContext> host, object message, string? key)
    {
        using var scope = host.CreateScope();
        var bus = scope.ServiceProvider.GetRequiredService<IMessageBus>();
        var options = new BroadcastOptions { CoalesceKey = key };
        switch (message)
        {
            case Delta delta: await bus.BroadcastAsync(delta, options); break;
            case Blocker blocker: await bus.BroadcastAsync(blocker, options); break;
        }
    }

    private static string Describe(IReadOnlyList<SparkMessage>? messages)
        => string.Join(", ", (messages ?? []).Select(m => $"{m.PayloadJson}={m.Status}"));

    [Fact]
    public async Task A_burst_of_one_key_is_handled_once_with_every_part_in_order()
    {
        var recorded = new Recorded();
        await using var host = NewHost(recorded, TimeSpan.FromMilliseconds(200));

        await PublishAsync(host, new Blocker { Name = "hold the lane" }, key: null);
        await recorded.BlockerStarted.Task.WaitAsync(TimeSpan.FromSeconds(60));

        await PublishAsync(host, new Delta { Parts = ["1"] }, "row-1");
        await PublishAsync(host, new Delta { Parts = ["2"] }, "row-1");
        await PublishAsync(host, new Delta { Parts = ["3"] }, "row-1");
        recorded.ReleaseBlocker.SetResult();

        var messages = await AsyncWait.ForAsync(
            () => MessagesAsync(host)!,
            all => all.Count(m => m.Status is EMessageStatus.Completed or EMessageStatus.Superseded) == 4,
            "the blocker and the burst to settle",
            Describe,
            TimeSpan.FromSeconds(60));

        recorded.Calls.Should().Equal(["1+2+3"], "the first message of the key absorbs the two after it, oldest first");
        var deltas = messages.Where(m => m.CoalesceKey == "row-1").ToList();
        deltas.Should().ContainSingle(m => m.Status == EMessageStatus.Completed);
        var survivor = deltas.Single(m => m.Status == EMessageStatus.Completed);
        deltas.Where(m => m.Status == EMessageStatus.Superseded).Should().HaveCount(2)
            .And.OnlyContain(m => m.SupersededBy == survivor.Id);
    }

    [Fact]
    public async Task A_failed_message_is_folded_into_the_next_one_of_its_key_instead_of_retried_after_it()
    {
        var recorded = new Recorded();
        // A backoff far beyond the test: the failed message may only be handled again inside the next one.
        await using var host = NewHost(recorded, TimeSpan.FromMinutes(10));

        await PublishAsync(host, new Delta { Parts = ["fail"] }, "row-2");
        await AsyncWait.ForAsync(
            () => MessagesAsync(host)!,
            all => all.Any(m => m.Status == EMessageStatus.Failed),
            "the first message to fail and park",
            Describe,
            TimeSpan.FromSeconds(60));

        await PublishAsync(host, new Delta { Parts = ["2"] }, "row-2");

        var messages = await AsyncWait.ForAsync(
            () => MessagesAsync(host)!,
            all => all.Any(m => m.Status == EMessageStatus.Completed),
            "the second message to complete",
            Describe,
            TimeSpan.FromSeconds(60));

        recorded.Calls.Should().Equal(["fail", "fail+2"], "the parked message is merged under the newer one, never run after it");
        messages.Should().ContainSingle(m => m.Status == EMessageStatus.Superseded)
            .Which.PayloadJson.Should().Contain("fail");
        messages.Should().NotContain(m => m.Status == EMessageStatus.Failed, "nothing is left to retry with the old payload");
    }

    [Fact]
    public async Task Different_keys_are_not_merged()
    {
        var recorded = new Recorded();
        await using var host = NewHost(recorded, TimeSpan.FromMilliseconds(200));

        await PublishAsync(host, new Blocker { Name = "hold the lane" }, key: null);
        await recorded.BlockerStarted.Task.WaitAsync(TimeSpan.FromSeconds(60));
        await PublishAsync(host, new Delta { Parts = ["a"] }, "row-a");
        await PublishAsync(host, new Delta { Parts = ["b"] }, "row-b");
        recorded.ReleaseBlocker.SetResult();

        await AsyncWait.ForAsync(
            () => MessagesAsync(host)!,
            all => all.Count(m => m.Status == EMessageStatus.Completed) == 3,
            "every message to complete",
            Describe,
            TimeSpan.FromSeconds(60));

        recorded.Calls.Should().Equal(["a", "b"]);
    }

    [Fact]
    public async Task A_key_without_a_coalescer_or_beside_a_deduplication_key_is_refused_at_publish()
    {
        var recorded = new Recorded();
        await using var host = NewHost(recorded, TimeSpan.FromMilliseconds(200));
        using var scope = host.CreateScope();
        var bus = scope.ServiceProvider.GetRequiredService<IMessageBus>();

        var noCoalescer = () => bus.BroadcastAsync(new Blocker(), new BroadcastOptions { CoalesceKey = "k" });
        await noCoalescer.Should().ThrowAsync<InvalidOperationException>().WithMessage("*IMessageCoalescer<Blocker>*");

        var both = () => bus.BroadcastAsync(new Delta(), new BroadcastOptions { CoalesceKey = "k", DeduplicationKey = "d" });
        await both.Should().ThrowAsync<ArgumentException>();
    }
}

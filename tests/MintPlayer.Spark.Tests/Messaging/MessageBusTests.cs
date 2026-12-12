using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Messaging;

public class MessageBusTests : MessagingTestDriver
{
    private record OrderPlaced(string OrderId, decimal Amount);

    /// <summary>The caller's own data change, saved with the message: a stored type, so every store keeps it (#777).</summary>
    public sealed class MbDataChange
    {
        public string? Id { get; set; }
        public string Name { get; set; } = "";
    }

    protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<MbDataChange>();

    [MessageQueue("custom-orders-queue")]
    private record OrderShipped(string OrderId);

    /// <summary>A broadcast opens sessions of its own: the scope's session is never touched.</summary>
    private IMessageBus NewBus(SparkMessagingOptions? options = null)
        => new MessageBus(Store, NSubstitute.Substitute.For<MintPlayer.Spark.Abstractions.Storage.ISparkSession>(),
            Options.Create(options ?? new SparkMessagingOptions()));

    [Fact]
    public async Task BroadcastAsync_persists_a_SparkMessage_with_inferred_queue_name_and_payload()
    {
        var bus = NewBus();

        await bus.BroadcastAsync(new OrderPlaced("orders/1", 99.95m));
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var messages = await session.ToListAsync(session.Query<SparkMessage>());
        messages.Should().ContainSingle();
        var message = messages[0];
        message.QueueName.Should().Be(typeof(OrderPlaced).FullName);
        message.MessageType.Should().Be(typeof(OrderPlaced).AssemblyQualifiedName);
        message.Status.Should().Be(EMessageStatus.Pending);
        message.PayloadJson.Should().Contain("orders/1").And.Contain("99.95");
        message.NextAttemptAtUtc.Should().NotHaveValue();
        message.MaxAttempts.Should().Be(5);
        message.AttemptCount.Should().Be(0);
    }

    [Fact]
    public async Task BroadcastAsync_with_MessageQueue_attribute_uses_the_attribute_queue_name()
    {
        var bus = NewBus();

        await bus.BroadcastAsync(new OrderShipped("orders/1"));
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var message = (await session.ToListAsync(session.Query<SparkMessage>())).Single();
        message.QueueName.Should().Be("custom-orders-queue");
    }

    /// <summary>
    /// Replaces the deleted <c>BroadcastAsync(message, queueName)</c> fact. That overload let a
    /// caller put a message on a queue name the consumer side could not know about: the manager
    /// discovers queues by reflecting over <c>IRecipient&lt;T&gt;</c> registrations and derives the
    /// name from the type, so an override that disagreed produced documents no worker ever
    /// selected — enqueued for ever, consumed by nobody, with the app reporting itself healthy. The
    /// queue name is a property of the message type, and now only <c>[MessageQueue]</c> sets it.
    /// </summary>
    [Fact]
    public async Task BroadcastOnceAsync_enqueues_once_per_deduplication_key()
    {
        var bus = NewBus();

        await bus.BroadcastOnceAsync(new OrderShipped("orders/1"), "delivery-abc");
        await bus.BroadcastOnceAsync(new OrderShipped("orders/1"), "delivery-abc");
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var messages = await session.ToListAsync(session.Query<SparkMessage>());

        messages.Should().ContainSingle("the second call carries a key already enqueued");
        // Ids compare ignoring case: a relational store keeps them lower case (#536 D7).
        messages[0].Id!.ToLowerInvariant().Should().Be(MessageBus.DeduplicationId(typeof(OrderShipped), "delivery-abc").ToLowerInvariant());
        messages[0].Id!.ToLowerInvariant().Should().StartWith("sparkmessages/delivery-abc.", "the key stays readable in the id");
    }

    /// <summary>
    /// The bug: the id was <c>SparkMessages/{sanitized key}</c>, so keys differing only in characters
    /// an id cannot hold, or only in letter case (RavenDB ids are case-insensitive), or used by two
    /// message types, all mapped to one document — and the second publish was silently dropped.
    /// </summary>
    [Theory]
    [InlineData("a:b", "a/b")]
    [InlineData("a:b", "a_b")]
    [InlineData("Delivery-1", "delivery-1")]
    public async Task BroadcastOnceAsync_keeps_keys_apart_that_used_to_sanitize_to_the_same_id(string first, string second)
    {
        var bus = NewBus();

        await bus.BroadcastOnceAsync(new OrderShipped("orders/1"), first);
        await bus.BroadcastOnceAsync(new OrderShipped("orders/2"), second);
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        (await session.CountAsync(session.Query<SparkMessage>())).Should().Be(2);
    }

    [Fact]
    public async Task BroadcastOnceAsync_namespaces_the_key_by_message_type()
    {
        var bus = NewBus();

        await bus.BroadcastOnceAsync(new OrderShipped("orders/1"), "delivery-abc");
        await bus.BroadcastOnceAsync(new OrderPlaced("orders/1", 1m), "delivery-abc");
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        (await session.CountAsync(session.Query<SparkMessage>())).Should().Be(2, "two message types may use one delivery id");
    }

    [Fact]
    public void The_deduplication_id_is_bounded_whatever_the_key_length()
    {
        var id = MessageBus.DeduplicationId(typeof(OrderShipped), new string('x', 5000));

        id.Length.Should().Be("SparkMessages/".Length + MessageBus.MaxReadableKeyLength + 1 + 32);
    }

    [Fact]
    public async Task BroadcastOptions_are_written_onto_the_stored_message()
    {
        var bus = NewBus(new SparkMessagingOptions
        {
            Queues = { ["custom-orders-queue"] = new SparkQueueOptions { MaxAttempts = 9 } },
        });
        var expires = DateTime.UtcNow.AddHours(1);

        await bus.BroadcastAsync(new OrderShipped("orders/1"), new BroadcastOptions
        {
            DeduplicationKey = "k",
            Delay = TimeSpan.FromMinutes(5),
            ExpiresAtUtc = expires,
            ScrubPayloadOnTerminal = true,
        });
        await bus.BroadcastAsync(new OrderShipped("orders/2"), new BroadcastOptions { MaxAttempts = 2 });
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var messages = await session.ToListAsync(session.Query<SparkMessage>());
        var first = messages.Single(m => m.PayloadJson.Contains("orders/1"));
        first.Id!.ToLowerInvariant().Should().Be(MessageBus.DeduplicationId(typeof(OrderShipped), "k").ToLowerInvariant(), "delay and deduplication combine");
        first.NextAttemptAtUtc!.Value.Should().BeCloseTo(DateTime.UtcNow.AddMinutes(5), TimeSpan.FromSeconds(30));
        first.WakeUp.Should().BeFalse();
        first.ExpiresAtUtc!.Value.Should().BeCloseTo(expires, TimeSpan.FromMilliseconds(1));
        first.ScrubPayloadOnTerminal.Should().BeTrue();
        first.MaxAttempts.Should().Be(9, "the queue's MaxAttempts overrides the global one");
        messages.Single(m => m.PayloadJson.Contains("orders/2")).MaxAttempts.Should().Be(2, "the publish's MaxAttempts overrides the queue's");
    }

    [Fact]
    public async Task A_queue_override_must_name_a_declared_queue()
    {
        var bus = NewBus(new SparkMessagingOptions { Queues = { ["mail-bulk"] = new SparkQueueOptions() } });

        await bus.BroadcastAsync(new OrderPlaced("orders/1", 1m), new BroadcastOptions { Queue = "mail-bulk" });
        var undeclared = () => bus.BroadcastAsync(new OrderPlaced("orders/2", 1m), new BroadcastOptions { Queue = "nobody-drains-this" });
        var invalid = () => bus.BroadcastAsync(new OrderPlaced("orders/3", 1m), new BroadcastOptions { Queue = "bad'name" });

        await undeclared.Should().ThrowAsync<InvalidOperationException>();
        await invalid.Should().ThrowAsync<ArgumentException>();
        await WaitForConsistencyAsync();
        using var session = OpenSession();
        ((await session.ToListAsync(session.Query<SparkMessage>())).Single()).QueueName.Should().Be("mail-bulk");
    }

    [Fact]
    public async Task BroadcastOnceAsync_sanitizes_a_key_that_is_not_a_legal_document_id()
    {
        var bus = NewBus();

        // The key comes from a request header in the motivating case, so it cannot be trusted to
        // be a legal RavenDB id.
        await bus.BroadcastOnceAsync(new OrderShipped("orders/1"), "a/b c|d");
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var message = (await session.ToListAsync(session.Query<SparkMessage>())).Single();
        message.Id!.ToLowerInvariant().Should().StartWith("sparkmessages/a_b_c_d.");
    }

    [Fact]
    public async Task DelayBroadcastAsync_sets_NextAttemptAtUtc_to_roughly_now_plus_delay()
    {
        var bus = NewBus();

        await bus.DelayBroadcastAsync(new OrderPlaced("orders/1", 10m), TimeSpan.FromMinutes(5));
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var message = (await session.ToListAsync(session.Query<SparkMessage>())).Single();
        message.NextAttemptAtUtc.Should().HaveValue();
        message.NextAttemptAtUtc!.Value.Should().BeCloseTo(DateTime.UtcNow.AddMinutes(5), TimeSpan.FromSeconds(30));
    }

    [Fact]
    public async Task DelayBroadcastAsync_stores_the_message_unwoken()
    {
        // Issue #233: a delayed message must not match the subscription query until
        // MessageRetrySweeper wakes it up after the delay elapses.
        var bus = NewBus();

        await bus.DelayBroadcastAsync(new OrderPlaced("orders/1", 10m), TimeSpan.FromMinutes(5));
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var message = (await session.ToListAsync(session.Query<SparkMessage>())).Single();
        message.Status.Should().Be(EMessageStatus.Pending);
        message.WakeUp.Should().BeFalse();
    }

    [Fact]
    public async Task MaxAttempts_from_options_is_written_onto_the_stored_message()
    {
        var bus = NewBus(new SparkMessagingOptions { MaxAttempts = 12 });

        await bus.BroadcastAsync(new OrderPlaced("orders/1", 10m));
        await WaitForConsistencyAsync();

        using var session = OpenSession();
        var message = (await session.ToListAsync(session.Query<SparkMessage>())).Single();
        message.MaxAttempts.Should().Be(12);
    }

    // ---- EnqueueAsync: publishing inside the scope's transaction (#467, S13; #482, D17; #536 D50) ---------------

    /// <summary>The outbox of a scope whose session is <paramref name="scopeSession"/>.</summary>
    private IMessageOutbox NewOutbox(ISparkSession scopeSession)
        => new MessageBus(Store, scopeSession, Options.Create(new SparkMessagingOptions()));

    [Fact]
    public async Task EnqueueAsync_commits_with_the_callers_save_and_not_before()
    {
        using (var session = OpenSession())
        {
            await NewOutbox(session).EnqueueAsync(new OrderPlaced("orders/2", 1m));
            await session.StoreAsync(new MbDataChange { Name = "the data change" }, "MbDataChanges/1");

            using (var other = OpenSession())
                (await other.CountAsync(other.Query<SparkMessage>(SparkSeeding.DefaultTimeout))).Should().Be(0, "only stored, not saved");

            await session.SaveChangesAsync();
        }

        using var verify = OpenSession();
        var message = (await verify.ToListAsync(verify.Query<SparkMessage>(SparkSeeding.DefaultTimeout))).Single();
        message.MessageType.Should().Be(typeof(OrderPlaced).AssemblyQualifiedName);
        message.Status.Should().Be(EMessageStatus.Pending);
        verify.GetId(message)!.ToLowerInvariant().Should().StartWith("sparkmessages/");
    }

    [Fact]
    public async Task EnqueueAsync_in_a_session_that_is_never_saved_publishes_nothing()
    {
        using (var session = OpenSession())
            await NewOutbox(session).EnqueueAsync(new OrderPlaced("orders/3", 1m));

        using var verify = OpenSession();
        (await verify.CountAsync(verify.Query<SparkMessage>(SparkSeeding.DefaultTimeout))).Should().Be(0);
    }

    [Fact]
    public async Task EnqueueAsync_refuses_a_deduplication_key()
    {
        using var session = OpenSession();
        var act = () => NewOutbox(session).EnqueueAsync(new OrderPlaced("orders/4", 1m), new BroadcastOptions { DeduplicationKey = "k" });

        await act.Should().ThrowAsync<ArgumentException>();
        session.OptimisticConcurrency.Should().BeFalse("the caller's session is left as it was");
    }

    // ---- durable after-commit interceptors: the recipient (#482, D17) ----------------------------------------

    private sealed class FixedDispatcher(bool found) : MintPlayer.Spark.Abstractions.Interceptors.ISparkAfterCommitDispatcher
    {
        public Task<bool> DispatchAsync(MintPlayer.Spark.Abstractions.Interceptors.SparkAfterCommitWork work, CancellationToken cancellationToken)
            => Task.FromResult(found);
    }

    private static MintPlayer.Spark.Abstractions.Interceptors.SparkAfterCommitWork Work() => new()
    {
        InterceptorType = "Some.Interceptor",
        IsDelete = true,
        Change = new MintPlayer.Spark.Abstractions.Interceptors.SparkCommittedChange
        {
            EntityType = "Some.Entity",
            Id = "Entities/1",
            Operation = MintPlayer.Spark.Abstractions.Interceptors.PersistentObjectOperation.Delete,
            OccurredAt = DateTimeOffset.UtcNow,
        },
    };

    [Fact]
    public async Task The_after_commit_recipient_dead_letters_work_for_an_interceptor_the_app_no_longer_has()
    {
        var act = () => new SparkAfterCommitRecipient(new FixedDispatcher(found: false)).HandleAsync(Work());

        // Non-retryable: retrying cannot make a removed interceptor appear, and the message must not loop.
        (await act.Should().ThrowAsync<NonRetryableException>()).Which.Message.Should().Contain("Some.Interceptor").And.Contain("Entities/1");
    }

    [Fact]
    public async Task The_after_commit_recipient_completes_when_the_interceptor_ran()
    {
        var act = () => new SparkAfterCommitRecipient(new FixedDispatcher(found: true)).HandleAsync(Work());
        await act.Should().NotThrowAsync();
    }

    [Fact]
    public void A_SparkAfterCommitWork_survives_the_message_payload_round_trip()
    {
        // The bus serializes with Newtonsoft; the payload's facts and flags must come back intact.
        var work = Work() with
        {
            Change = Work().Change with
            {
                IsReplaced = true,
                PreviousChangeVector = "A:1-x",
                Facts = new Dictionary<string, string> { ["Reason"] = "spam" },
            },
        };
        var json = Newtonsoft.Json.JsonConvert.SerializeObject(work);
        var back = Newtonsoft.Json.JsonConvert.DeserializeObject<MintPlayer.Spark.Abstractions.Interceptors.SparkAfterCommitWork>(json)!;

        back.InterceptorType.Should().Be("Some.Interceptor");
        back.IsDelete.Should().BeTrue();
        back.Change.IsReplaced.Should().BeTrue();
        back.Change.PreviousChangeVector.Should().Be("A:1-x");
        back.Change.Reason.Should().Be("spam");
        back.Change.Operation.Should().Be(MintPlayer.Spark.Abstractions.Interceptors.PersistentObjectOperation.Delete);
    }
}

using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;
using Newtonsoft.Json;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800 M4: the processor's steps (D6, D7, D8). A failure is judged by the step it happens in, not by its type:
/// <list type="bullet">
/// <item><b>reading the message</b> (its type, its payload, a coalescer's <c>Merge</c>): a defect in the message, dead-lettered
/// at once;</item>
/// <item><b>running one pair</b> (building its recipient, then <c>HandleAsync</c>): the pair's failure, charged to its budget;</item>
/// <item><b>store work</b> (loads, admission, the outcome saves): infrastructure, parked uncharged.</item>
/// </list>
/// The processor is resolved from a real <c>AddSparkMessaging</c> container, so the allow-list and the recipient registry are
/// the ones an app gets.
/// </summary>
public class MessageProcessorFaultTests : MessagingTestDriver
{
    private const string Owner = "this-node/0001";
    private const string Queue = "processor-fault-tests";

    [MessageQueue(Queue)]
    public sealed class Ping
    {
        public string? Text { get; set; }
    }

    /// <summary>Records what it handled. Shared by the instance registrations.</summary>
    public sealed class Seen
    {
        public List<string> Items { get; } = [];
    }

    public sealed class HealthyRecipient(Seen seen) : IRecipient<Ping>
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            lock (seen) seen.Items.Add($"healthy:{message.Text}");
            return Task.CompletedTask;
        }
    }

    /// <summary>A recipient that cannot be built: its constructor throws, as one with a broken dependency does.</summary>
    public sealed class UnbuildableRecipient : IRecipient<Ping>
    {
        public UnbuildableRecipient() => throw new InvalidOperationException("The recipient's constructor failed.");

        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    /// <summary>Handles, then makes the save that records its success fail once.</summary>
    public sealed class SucceedsThenTheSaveFails(Seen seen, SessionFaults faults) : IRecipient<Ping>
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            lock (seen) seen.Items.Add($"saved-late:{message.Text}");
            faults.FailNextSave();
            return Task.CompletedTask;
        }
    }

    /// <summary>Built by a factory registration.</summary>
    public sealed class FactoryRecipient(Seen seen) : IRecipient<Ping>
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            lock (seen) seen.Items.Add($"factory:{message.Text}");
            return Task.CompletedTask;
        }
    }

    public sealed class ThrowingCoalescer : IMessageCoalescer<Ping>
    {
        public Ping Merge(Ping older, Ping newer) => throw new InvalidOperationException("Merge failed.");
    }

    [Fact]
    public async Task A_recipient_that_cannot_be_built_is_charged_and_dead_lettered_while_its_sibling_runs_once()
    {
        var seen = new Seen();
        var faults = new SessionFaults(Store);
        await using var provider = Container(faults, services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
            services.AddScoped<IRecipient<Ping>, UnbuildableRecipient>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        for (var run = 1; run <= 3; run++)
        {
            await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);
            if (run < 3)
                await ClaimAgainAsync(id);
        }

        var message = await LoadAsync(id);
        seen.Items.Should().Equal(["healthy:hello"], "a pair that succeeded never runs again because a sibling failed");
        message.Handlers.Should().HaveCount(2, "a recipient that cannot be built is still a pair: dropped, it would never be charged");
        var broken = message.Handlers.Single(h => h.HandlerType == typeof(UnbuildableRecipient).AssemblyQualifiedName);
        broken.Status.Should().Be(EHandlerStatus.DeadLettered);
        broken.AttemptCount.Should().Be(3);
        broken.LastError.Should().Be("The recipient's constructor failed.");
        message.Handlers.Single(h => h.HandlerType == typeof(HealthyRecipient).AssemblyQualifiedName).Status.Should().Be(EHandlerStatus.Completed);
        message.Status.Should().Be(EMessageStatus.Completed, "one pair completed and the other is dead-lettered");
    }

    [Fact]
    public async Task A_save_that_fails_after_a_successful_handler_parks_the_message_and_charges_nothing()
    {
        var seen = new Seen();
        var faults = new SessionFaults(Store);
        await using var provider = Container(faults, services =>
        {
            services.AddSingleton(seen);
            services.AddSingleton(faults);
            services.AddScoped<IRecipient<Ping>, SucceedsThenTheSaveFails>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        var message = await LoadAsync(id);
        faults.Failed.Should().ContainSingle("the save after the handler must have failed");
        seen.Items.Should().Equal(["saved-late:hello"]);
        var pair = message.Handlers.Single();
        pair.AttemptCount.Should().Be(0, "the handler did not fail: the store did, after it");
        pair.Status.Should().Be(EHandlerStatus.Completed, "the park stores the Completed status the session already held");
        message.Status.Should().Be(EMessageStatus.Failed, "store work that fails parks the message");
        message.OwnerId.Should().BeNull("a parked message is claimed by nobody, or the sweeper would miss it");
        message.NextAttemptAtUtc.Should().HaveValue();
    }

    [Fact]
    public async Task A_malformed_payload_is_dead_lettered_at_once()
    {
        // Replaces MessageProcessorTests.A_malformed_payload_parks_the_message_for_a_retry: the same stored text fails the
        // same way every time, so a retry can never succeed.
        await using var provider = Container(new SessionFaults(Store), services => services.AddScoped<IRecipient<Ping>, HealthyRecipient>());
        var id = await SeedMessageAsync(maxAttempts: 3, payloadJson: "{ not json");

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        var message = await LoadAsync(id);
        message.Status.Should().Be(EMessageStatus.DeadLettered);
        message.DeadLetterReason.Should().Be(EDeadLetterReason.NonRetryable);
        message.OwnerId.Should().BeNull();
        message.NextAttemptAtUtc.Should().NotHaveValue("nothing is scheduled for a message no retry can read");
    }

    [Fact]
    public async Task A_coalescer_whose_merge_throws_dead_letters_the_message_at_once()
    {
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
            services.AddSingleton<IMessageCoalescer<Ping>, ThrowingCoalescer>();
        });
        var older = await SeedMessageAsync(maxAttempts: 3, shape: m =>
        {
            m.CoalesceKey = "row-1";
            m.Status = EMessageStatus.Pending;
            m.OwnerId = null;
            m.ClaimExpiresAtUtc = null;
            m.QueuedAtUtc = DateTime.UtcNow.AddSeconds(-10);
        });
        var id = await SeedMessageAsync(maxAttempts: 3, shape: m =>
        {
            m.CoalesceKey = "row-1";
            m.QueuedAtUtc = DateTime.UtcNow;
        });

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        var message = await LoadAsync(id);
        message.Status.Should().Be(EMessageStatus.DeadLettered, "a Merge that throws fails the same way on every retry");
        message.DeadLetterReason.Should().Be(EDeadLetterReason.NonRetryable);
        seen.Items.Should().BeEmpty("no handler runs on a message that could not be read");
        (await LoadAsync(older)).Status.Should().Be(EMessageStatus.Pending, "nothing was merged, so the older message is untouched");
    }

    [Fact]
    public async Task A_recipient_registered_with_a_factory_runs_beside_one_registered_by_type()
    {
        // A factory registration of IRecipient<T> made the allow-list's constructor throw: it asked a non-keyed descriptor for
        // its KeyedImplementationType. Every message of every queue then failed before any handler ran (F17).
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
            services.AddScoped<IRecipient<Ping>>(sp => new FactoryRecipient(sp.GetRequiredService<Seen>()));
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        var message = await LoadAsync(id);
        seen.Items.Should().BeEquivalentTo(["healthy:hello", "factory:hello"]);
        message.Status.Should().Be(EMessageStatus.Completed);
    }

    /// <summary>The second of two factory registrations that declare the same type.</summary>
    public sealed class OtherFactoryRecipient(Seen seen) : IRecipient<Ping>
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            lock (seen) seen.Items.Add($"other-factory:{message.Text}");
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task Two_factory_registrations_that_declare_the_same_type_each_run_once()
    {
        // A factory is known by the type it declares, so both pairs are stored as IRecipient<Ping>: the k-th pair of a
        // type is the k-th registration of that type, or the first would run twice and the second never (#800 M4).
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>>(sp => new FactoryRecipient(sp.GetRequiredService<Seen>()));
            services.AddScoped<IRecipient<Ping>>(sp => new OtherFactoryRecipient(sp.GetRequiredService<Seen>()));
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        seen.Items.Should().BeEquivalentTo(["factory:hello", "other-factory:hello"]);
        (await LoadAsync(id)).Status.Should().Be(EMessageStatus.Completed);
    }

    /// <summary>Built by the processor (D6), so DI does not dispose it: the processor must.</summary>
    public sealed class AsyncDisposableRecipient(Seen seen) : IRecipient<Ping>, IAsyncDisposable
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            lock (seen) seen.Items.Add($"async-disposable:{message.Text}");
            return Task.CompletedTask;
        }

        public ValueTask DisposeAsync()
        {
            lock (seen) seen.Items.Add("async-disposed");
            return ValueTask.CompletedTask;
        }
    }

    /// <summary>Handles, then fails to dispose.</summary>
    public sealed class FailsToDispose(Seen seen) : IRecipient<Ping>, IDisposable
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            lock (seen) seen.Items.Add($"fails-to-dispose:{message.Text}");
            return Task.CompletedTask;
        }

        public void Dispose()
        {
            lock (seen) seen.Items.Add("dispose-failed");
            throw new InvalidOperationException("The recipient's Dispose failed.");
        }
    }

    [Fact]
    public async Task A_recipient_the_processor_built_is_disposed_once_and_a_failing_dispose_leaves_its_pair_completed()
    {
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, AsyncDisposableRecipient>();
            services.AddScoped<IRecipient<Ping>, FailsToDispose>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        seen.Items.Should().Equal(["async-disposable:hello", "async-disposed", "fails-to-dispose:hello", "dispose-failed"],
            "each recipient is disposed right after its handler, and only by the processor");
        var message = await LoadAsync(id);
        message.Handlers.Should().OnlyContain(h => h.Status == EHandlerStatus.Completed && h.AttemptCount == 0,
            "a handler that ran is not failed by its clean-up");
        message.Status.Should().Be(EMessageStatus.Completed);
    }

    /// <summary>A scoped service that disposes only asynchronously: a synchronous scope.Dispose() throws for it.</summary>
    public sealed class DisposesOnlyAsynchronously(Seen seen) : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            lock (seen) seen.Items.Add("scoped-async-disposed");
            return ValueTask.CompletedTask;
        }
    }

    /// <summary>A scoped service whose Dispose fails.</summary>
    public sealed class FailsToDisposeInTheScope(Seen seen) : IDisposable
    {
        public void Dispose()
        {
            lock (seen) seen.Items.Add("scoped-dispose-failed");
            throw new InvalidOperationException("A scoped service's Dispose failed.");
        }
    }

    public sealed class UsesAnAsynchronouslyDisposedService(Seen seen, DisposesOnlyAsynchronously service) : IRecipient<Ping>
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            GC.KeepAlive(service);
            lock (seen) seen.Items.Add($"scoped:{message.Text}");
            return Task.CompletedTask;
        }
    }

    public sealed class UsesAFailingToDisposeService(Seen seen, FailsToDisposeInTheScope service) : IRecipient<Ping>
    {
        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            GC.KeepAlive(service);
            lock (seen) seen.Items.Add($"scoped:{message.Text}");
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task The_message_scope_is_disposed_asynchronously_so_a_service_that_disposes_only_so_is_disposed()
    {
        // A synchronous scope.Dispose() throws for such a service, and that turned every message of its recipient into a
        // store failure: parked, never completed.
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<DisposesOnlyAsynchronously>();
            services.AddScoped<IRecipient<Ping>, UsesAnAsynchronouslyDisposedService>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        seen.Items.Should().Equal(["scoped:hello", "scoped-async-disposed"]);
        (await LoadAsync(id)).Status.Should().Be(EMessageStatus.Completed);
    }

    [Fact]
    public async Task A_scoped_service_that_fails_to_dispose_changes_no_outcome()
    {
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<FailsToDisposeInTheScope>();
            services.AddScoped<IRecipient<Ping>, UsesAFailingToDisposeService>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        seen.Items.Should().Equal(["scoped:hello", "scoped-dispose-failed"]);
        var message = await LoadAsync(id);
        message.Status.Should().Be(EMessageStatus.Completed, "the handler ran: a clean-up that fails after it is logged, not a store failure");
        message.Handlers.Single().AttemptCount.Should().Be(0);
    }

    /// <summary>Registered as a singleton: DI builds it once and keeps it.</summary>
    public sealed class SingletonRecipient(Seen seen) : IRecipient<Ping>, IDisposable
    {
        public int Handled;

        public bool Disposed { get; private set; }

        public Task HandleAsync(Ping message, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Handled);
            lock (seen) seen.Items.Add($"singleton:{message.Text}");
            return Task.CompletedTask;
        }

        public void Dispose() => Disposed = true;
    }

    [Fact]
    public async Task A_singleton_recipient_is_the_one_DI_keeps_and_the_processor_never_disposes_it()
    {
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
            services.AddSingleton<IRecipient<Ping>, SingletonRecipient>();
        });
        var first = await SeedMessageAsync(maxAttempts: 3);
        var second = await SeedMessageAsync(maxAttempts: 3);

        await Processor(provider).ProcessAsync(first, Owner, CancellationToken.None);
        await Processor(provider).ProcessAsync(second, Owner, CancellationToken.None);

        using var scope = provider.CreateScope();
        var singleton = scope.ServiceProvider.GetServices<IRecipient<Ping>>().OfType<SingletonRecipient>().Single();
        singleton.Handled.Should().Be(2, "both messages ran on DI's one instance, found among the registrations by its index");
        singleton.Disposed.Should().BeFalse("DI owns a singleton, not the processor");
        seen.Items.Should().Equal(["healthy:hello", "singleton:hello", "healthy:hello", "singleton:hello"]);
        (await LoadAsync(first)).Status.Should().Be(EMessageStatus.Completed);
        (await LoadAsync(second)).Status.Should().Be(EMessageStatus.Completed);
    }

    public sealed class AppendingCoalescer : IMessageCoalescer<Ping>
    {
        public Ping Merge(Ping older, Ping newer) => new() { Text = $"{older.Text}+{newer.Text}" };
    }

    [Fact]
    public async Task An_earlier_message_of_the_key_that_cannot_be_read_is_superseded_and_the_newer_runs_alone()
    {
        var seen = new Seen();
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
            services.AddSingleton<IMessageCoalescer<Ping>, AppendingCoalescer>();
        });
        var unreadable = await SeedMessageAsync(maxAttempts: 3, payloadJson: "{ not json", shape: m =>
        {
            m.CoalesceKey = "row-1";
            m.Status = EMessageStatus.Pending;
            m.OwnerId = null;
            m.ClaimExpiresAtUtc = null;
            m.QueuedAtUtc = DateTime.UtcNow.AddSeconds(-10);
        });
        var id = await SeedMessageAsync(maxAttempts: 3, shape: m =>
        {
            m.CoalesceKey = "row-1";
            m.QueuedAtUtc = DateTime.UtcNow;
        });

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        seen.Items.Should().Equal(["healthy:hello"], "nothing of the unreadable message is merged in");
        (await LoadAsync(id)).Status.Should().Be(EMessageStatus.Completed);
        var earlier = await LoadAsync(unreadable);
        earlier.Status.Should().Be(EMessageStatus.Superseded, "an unreadable message must not hold its key's later messages back");
        earlier.SupersededBy.Should().Be(id);
    }

    [Fact]
    public async Task A_message_that_became_unreadable_after_a_pair_completed_dead_letters_only_the_unfinished_pairs()
    {
        // Its class changed in a deployment between two attempts: the stored payload no longer reads, and no retry can.
        await using var provider = Container(new SessionFaults(Store), services =>
        {
            services.AddSingleton(new Seen());
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
            services.AddScoped<IRecipient<Ping>, FactoryRecipient>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3, payloadJson: "{ not json", shape: m => m.Handlers =
        [
            new HandlerExecution { HandlerType = typeof(HealthyRecipient).AssemblyQualifiedName!, Status = EHandlerStatus.Completed },
            new HandlerExecution { HandlerType = typeof(FactoryRecipient).AssemblyQualifiedName!, Status = EHandlerStatus.Failed, AttemptCount = 1 },
        ]);

        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        var message = await LoadAsync(id);
        message.Status.Should().Be(EMessageStatus.DeadLettered);
        message.DeadLetterReason.Should().Be(EDeadLetterReason.NonRetryable);
        message.Handlers[0].Status.Should().Be(EHandlerStatus.Completed, "a pair that ran keeps its outcome");
        message.Handlers[0].LastError.Should().BeNull();
        message.Handlers[1].Status.Should().Be(EHandlerStatus.DeadLettered);
        message.Handlers[1].AttemptCount.Should().Be(1, "an unreadable message is not the pair's failure: nothing is charged");
        message.Handlers[1].LastError.Should().StartWith("Cannot read the payload as Ping");
    }

    [Fact]
    public async Task A_store_error_while_listing_the_pairs_parks_the_message_uncharged()
    {
        var seen = new Seen();
        var faults = new SessionFaults(Store);
        await using var provider = Container(faults, services =>
        {
            services.AddSingleton(seen);
            services.AddScoped<IRecipient<Ping>, HealthyRecipient>();
        });
        var id = await SeedMessageAsync(maxAttempts: 3);

        faults.FailNextSave(); // The first save is the first pickup's list of pairs.
        await Processor(provider).ProcessAsync(id, Owner, CancellationToken.None);

        var message = await LoadAsync(id);
        faults.Failed.Should().ContainSingle();
        message.Status.Should().Be(EMessageStatus.Failed, "store work that fails parks the message");
        message.Handlers.Should().OnlyContain(h => h.AttemptCount == 0, "no pair failed");
    }

    // --- Harness --------------------------------------------------------------

    private ServiceProvider Container(SessionFaults faults, Action<IServiceCollection> configure)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        AddStore(services);
        services.AddSingleton<ISparkStore>(faults);
        services.AddSparkMessaging();
        configure(services);
        return services.BuildServiceProvider();
    }

    private static MessageProcessor Processor(IServiceProvider provider) => provider.GetRequiredService<MessageProcessor>();

    private async Task<string> SeedMessageAsync(int maxAttempts, string? payloadJson = null, Action<SparkMessage>? shape = null)
    {
        var message = new SparkMessage
        {
            QueueName = Queue,
            MessageType = typeof(Ping).AssemblyQualifiedName!,
            PayloadJson = payloadJson ?? JsonConvert.SerializeObject(new Ping { Text = "hello" }),
            CreatedAtUtc = DateTime.UtcNow,
            MaxAttempts = maxAttempts,
            AttemptCount = 1,
            Status = EMessageStatus.Processing,
            OwnerId = Owner,
            ClaimExpiresAtUtc = DateTime.UtcNow.AddMinutes(5),
        };
        shape?.Invoke(message);
        await SeedAsync(session => session.StoreAsync(message));
        return message.Id!;
    }

    /// <summary>What the feeder does when a parked message is due again: claims it for this owner.</summary>
    private async Task ClaimAgainAsync(string id)
    {
        using var session = OpenSession();
        var message = (await session.LoadAsync<SparkMessage>(id))!;
        message.Status = EMessageStatus.Processing;
        message.OwnerId = Owner;
        message.ClaimExpiresAtUtc = DateTime.UtcNow.AddMinutes(5);
        message.NextAttemptAtUtc = null;
        await session.SaveChangesAsync();
    }

    private async Task<SparkMessage> LoadAsync(string id)
    {
        using var session = OpenSession();
        return (await session.LoadAsync<SparkMessage>(id))!;
    }
}

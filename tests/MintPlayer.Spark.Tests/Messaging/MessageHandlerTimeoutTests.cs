using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;
using Newtonsoft.Json;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800 D15: <c>HandlerTimeout</c> frees the lane even when the handler ignores its token. After the timeout cancels the
/// token, the processor waits a grace period; a handler still running then is abandoned: its pair is charged, the message
/// is parked and the lane moves on. While the abandoned run lives, a retry of that pair does not start, and costs nothing.
/// </summary>
public class MessageHandlerTimeoutTests : MessagingTestDriver
{
    private const string Queue = "handler-timeout-lane";
    private static readonly TimeSpan PollTimeout = TimeSpan.FromSeconds(20);

    [MessageQueue(Queue)]
    public sealed class Job
    {
        public string Name { get; set; } = string.Empty;
    }

    /// <summary>"deaf" never looks at its token: it runs until the test releases it. Every other job ends at once.</summary>
    public sealed class Recipient : IRecipient<Job>
    {
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public ConcurrentQueue<string> Started { get; } = new();

        public ConcurrentQueue<string> Finished { get; } = new();

        public async Task HandleAsync(Job message, CancellationToken cancellationToken = default)
        {
            Started.Enqueue(message.Name);
            if (message.Name == "deaf")
                await Release.Task;
            Finished.Enqueue(message.Name);
        }
    }

    [Fact]
    public async Task A_handler_that_ignores_its_token_is_abandoned_its_lane_moves_on_and_its_retry_waits_for_it()
    {
        var recipient = new Recipient();
        var services = new ServiceCollection();
        services.AddLogging();
        AddStore(services);
        services.AddSparkMessaging(o => o.HandlerTimeout = TimeSpan.FromSeconds(1));
        services.AddSingleton<IRecipient<Job>>(recipient);
        await using var provider = services.BuildServiceProvider();
        var processor = provider.GetRequiredService<MessageProcessor>();
        processor.AbandonGrace = TimeSpan.FromSeconds(1);
        var router = provider.GetRequiredService<MessageQueueRouter>();
        router.Start(CancellationToken.None);

        try
        {
            var deaf = await SeedClaimedJobAsync("deaf");
            var next = await SeedClaimedJobAsync("next");
            await router.RouteAsync(Queue, deaf, CancellationToken.None);
            await router.RouteAsync(Queue, next, CancellationToken.None);

            await AsyncWait.UntilAsync(() => recipient.Finished.Contains("next"),
                "the lane's next message to run once the deaf handler was abandoned", PollTimeout);

            var abandoned = await LoadAsync(deaf);
            abandoned.Status.Should().Be(EMessageStatus.Failed, "an abandoned run parks its message");
            var pair = abandoned.Handlers.Single();
            pair.AttemptCount.Should().Be(1, "a handler that ignores its token is charged for it");
            pair.LastError.Should().Contain("did not honour its cancellation token");

            // A retry while the abandoned run still lives: deferred, neither started nor charged.
            await ClaimAgainAsync(deaf);
            await processor.ProcessAsync(deaf, MessageClaims.NodeId, CancellationToken.None);
            recipient.Started.Count(n => n == "deaf").Should().Be(1, "two runs of one pair must never overlap");
            (await LoadAsync(deaf)).Handlers.Single().AttemptCount.Should().Be(1, "a deferred retry costs nothing");

            // Once the abandoned run ends, it is forgotten, and the retry runs.
            recipient.Release.SetResult();
            await AsyncWait.UntilAsync(() => processor.AbandonedRunCount == 0, "the abandoned run to be forgotten when it ends", PollTimeout);
            await ClaimAgainAsync(deaf);
            await processor.ProcessAsync(deaf, MessageClaims.NodeId, CancellationToken.None);
            (await LoadAsync(deaf)).Status.Should().Be(EMessageStatus.Completed);
        }
        finally
        {
            recipient.Release.TrySetResult();
        }
    }

    /// <summary>What the scoped recipients below report to the test, and what releases them.</summary>
    public sealed class Gate
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public int RecipientDisposals;

        public int ScopeDisposals;
    }

    /// <summary>A scoped dependency whose Dispose fails: the scope's own disposal throws.</summary>
    public sealed class FailsToDisposeWithItsScope(Gate gate) : IDisposable
    {
        public void Dispose()
        {
            Interlocked.Increment(ref gate.ScopeDisposals);
            throw new InvalidOperationException("A scoped service's Dispose failed.");
        }
    }

    /// <summary>Built by the processor (so it owns it), deaf to its token, and ending as the test releases it.</summary>
    public sealed class DeafOwnedRecipient(Gate gate, FailsToDisposeWithItsScope dependency) : IRecipient<Job>, IDisposable
    {
        public async Task HandleAsync(Job message, CancellationToken cancellationToken = default)
        {
            GC.KeepAlive(dependency);
            gate.Started.TrySetResult();
            await gate.Release.Task;
        }

        public void Dispose() => Interlocked.Increment(ref gate.RecipientDisposals);
    }

    [Fact]
    public async Task An_abandoned_run_that_ends_failing_is_logged_and_its_recipient_and_scope_are_disposed_only_then()
    {
        var gate = new Gate();
        var logs = new ConcurrentQueue<(LogLevel Level, string Message, Exception? Exception)>();
        await using var provider = OwnedRecipientContainer(gate, logs);
        var processor = provider.GetRequiredService<MessageProcessor>();
        processor.AbandonGrace = TimeSpan.FromMilliseconds(200);
        var id = await SeedClaimedJobAsync("deaf");

        // HandlerTimeout, as ClaimedExecution fires it: once the handler runs, so the timeout cannot land in the load.
        using var timeout = new CancellationTokenSource();
        var processing = processor.ProcessAsync(id, MessageClaims.NodeId, timeout.Token);
        await gate.Started.Task.WaitAsync(PollTimeout);
        await timeout.CancelAsync();
        await processing.WaitAsync(PollTimeout);

        (await LoadAsync(id)).Handlers.Single().LastError.Should().Contain("did not honour its cancellation token");
        processor.AbandonedRunCount.Should().Be(1);
        gate.RecipientDisposals.Should().Be(0, "the abandoned run still uses its recipient");
        gate.ScopeDisposals.Should().Be(0, "nor may its scope be disposed under it");

        gate.Release.SetException(new InvalidOperationException("The abandoned run failed at last."));

        await AsyncWait.UntilAsync(() => processor.AbandonedRunCount == 0, "the abandoned run to be forgotten when it ends", PollTimeout);
        gate.RecipientDisposals.Should().Be(1);
        gate.ScopeDisposals.Should().Be(1, "the scope is disposed when the run ends, and its failure does not keep the run registered");
        logs.Should().Contain(e => e.Level == LogLevel.Warning && e.Message.Contains("ended at last, failing")
            && e.Exception != null && e.Exception.Message == "The abandoned run failed at last.");
        logs.Should().Contain(e => e.Level == LogLevel.Warning && e.Message.Contains($"Disposing the scope of message {id} failed"));
    }

    [Fact]
    public async Task A_stop_during_a_handler_that_ignores_its_token_waits_for_it_instead_of_abandoning_it()
    {
        var gate = new Gate();
        var logs = new ConcurrentQueue<(LogLevel Level, string Message, Exception? Exception)>();
        await using var provider = OwnedRecipientContainer(gate, logs);
        var processor = provider.GetRequiredService<MessageProcessor>();
        processor.AbandonGrace = TimeSpan.FromMilliseconds(200);
        var id = await SeedClaimedJobAsync("deaf");

        // A stop cancels the stopping token and, through it, the token the handler holds (ClaimedExecution links them).
        using var stop = new CancellationTokenSource();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        var processing = processor.ProcessAsync(id, MessageClaims.NodeId, timeout.Token, stop.Token);
        await gate.Started.Task.WaitAsync(PollTimeout);
        await stop.CancelAsync();

        await Task.Delay(processor.AbandonGrace * 3);
        processing.IsCompleted.Should().BeFalse("a stop is not a timeout: the run is waited for, never abandoned");
        processor.AbandonedRunCount.Should().Be(0);

        gate.Release.SetResult();
        await processing.WaitAsync(PollTimeout);

        var message = await LoadAsync(id);
        var pair = message.Handlers.Single();
        pair.Status.Should().Be(EHandlerStatus.Completed, "the handler finished, and its outcome is kept");
        pair.AttemptCount.Should().Be(0, "a shutdown charges nothing");
        message.Status.Should().Be(EMessageStatus.Failed, "a stop parks the message for whichever host takes over");
        message.OwnerId.Should().BeNull();
        (message.NextAttemptAtUtc <= DateTime.UtcNow).Should().BeTrue("a shutdown parks the message due at once, not for a backoff");
        logs.Should().NotContain(e => e.Message.Contains("Unexpected error processing message"),
            "neither the stop nor the scope's failing clean-up is a store failure");
    }

    // --- Harness --------------------------------------------------------------

    private ServiceProvider OwnedRecipientContainer(Gate gate, ConcurrentQueue<(LogLevel Level, string Message, Exception? Exception)> logs)
    {
        var services = new ServiceCollection();
        services.AddLogging(logging => logging.AddProvider(new RecordingLoggerProvider(logs)));
        AddStore(services);
        services.AddSparkMessaging();
        services.AddSingleton(gate);
        services.AddScoped<FailsToDisposeWithItsScope>();
        services.AddScoped<IRecipient<Job>, DeafOwnedRecipient>();
        return services.BuildServiceProvider();
    }

    private sealed class RecordingLoggerProvider(ConcurrentQueue<(LogLevel Level, string Message, Exception? Exception)> entries) : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new Logger(entries);

        public void Dispose()
        {
        }

        private sealed class Logger(ConcurrentQueue<(LogLevel Level, string Message, Exception? Exception)> entries) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                => entries.Enqueue((logLevel, formatter(state, exception), exception));
        }
    }

    private async Task<string> SeedClaimedJobAsync(string name)
    {
        var message = new SparkMessage
        {
            QueueName = Queue,
            MessageType = typeof(Job).AssemblyQualifiedName!,
            PayloadJson = JsonConvert.SerializeObject(new Job { Name = name }),
            CreatedAtUtc = DateTime.UtcNow,
            MaxAttempts = 5,
            AttemptCount = 1,
            Status = EMessageStatus.Processing,
            OwnerId = MessageClaims.NodeId,
            ClaimExpiresAtUtc = DateTime.UtcNow.AddMinutes(5),
        };
        await SeedAsync(session => session.StoreAsync(message));
        return message.Id!;
    }

    /// <summary>What the feeder does when a parked message is due again: claims it for this node.</summary>
    private async Task ClaimAgainAsync(string id)
    {
        using var session = OpenSession();
        var message = (await session.LoadAsync<SparkMessage>(id))!;
        message.Status = EMessageStatus.Processing;
        message.OwnerId = MessageClaims.NodeId;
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

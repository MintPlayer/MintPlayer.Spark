using System.Collections.Concurrent;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Storage.InMemory;
using MintPlayer.Spark.SubscriptionWorker;
using MintPlayer.Spark.Testing;
using NSubstitute;

namespace MintPlayer.Spark.Tests.SubscriptionWorker;

/// <summary>
/// #800 D13: what a failing store does to a <see cref="SparkSubscriptionWorker{T}"/>. The providers classify, the base
/// class acts: a <see cref="SparkSubscriptionException"/> from <c>EnsureAsync</c> is a refusal (wrong code or
/// configuration) and fails the start; anything else is transient, retried every <c>RetryDelay</c> until
/// <c>MaxDownTime</c>, and then ends the worker the way a subscription that cannot run does, without faulting the host.
/// <para>
/// No store server: the in-memory provider, behind a wrapper that injects the failures.
/// </para>
/// </summary>
public class SparkSubscriptionWorkerFailureTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(20);

    private static readonly ISparkStoreReadiness Ready = new SparkStoreReadiness(Substitute.For<IServiceProvider>());

    public sealed class FailDoc
    {
        public string? Id { get; set; }
        public string? Name { get; set; }
    }

    private sealed class ProbeWorker(ISparkSubscriptions subscriptions, TimeSpan maxDownTime)
        : SparkSubscriptionWorker<FailDoc>(subscriptions, NullLoggerFactory.Instance, Ready)
    {
        public ConcurrentQueue<string> Processed { get; } = new();
        public TaskCompletionSource<Exception> NonRecoverable { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool Started;

        protected override string SubscriptionName => "FailProbe";
        protected override TimeSpan RetryDelay => TimeSpan.FromMilliseconds(50);
        protected override TimeSpan MaxDownTime => maxDownTime;

        protected override Task ProcessBatchAsync(SparkSubscriptionBatch<FailDoc> batch, CancellationToken cancellationToken)
        {
            foreach (var item in batch.Items)
                Processed.Enqueue(item.Id);
            return Task.CompletedTask;
        }

        protected override Task OnWorkerStartedAsync()
        {
            Started = true;
            return Task.CompletedTask;
        }

        protected override Task OnNonRecoverableErrorAsync(Exception exception)
        {
            NonRecoverable.TrySetResult(exception);
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task A_transient_EnsureAsync_error_is_retried_and_the_worker_runs()
    {
        var (store, subscriptions) = NewStore();
        var flaky = new FlakySubscriptions(subscriptions) { EnsureFailures = 2 };
        var worker = new ProbeWorker(flaky, TimeSpan.FromMinutes(1));

        await RunAsync(worker, async () =>
        {
            var id = await SeedAsync(store, "after the retries");
            await AsyncWait.UntilAsync(() => worker.Processed.Contains(id), "the worker to run once EnsureAsync recovered", Timeout);

            flaky.EnsureCalls.Should().BeGreaterThanOrEqualTo(3, "two transient failures, then the definition went through");
            worker.ExecuteTask!.IsCompleted.Should().BeFalse("a transient error neither ends the worker nor faults the host");
        });
    }

    [Fact]
    public async Task An_EnsureAsync_error_that_lasts_past_MaxDownTime_ends_the_worker_without_a_fault()
    {
        var (_, subscriptions) = NewStore();
        var flaky = new FlakySubscriptions(subscriptions) { EnsureFailures = int.MaxValue };
        var worker = new ProbeWorker(flaky, TimeSpan.FromMilliseconds(300));

        await RunAsync(worker, async () =>
        {
            await AsyncWait.UntilAsync(() => worker.ExecuteTask is { IsCompleted: true }, "the worker to give up after MaxDownTime", Timeout);

            worker.ExecuteTask!.IsFaulted.Should().BeFalse("only a refusal fails the start; a store that stays down ends the worker");
            worker.NonRecoverable.Task.IsCompleted.Should().BeTrue("the non-recoverable path ran");
            worker.Started.Should().BeFalse();
            flaky.EnsureCalls.Should().BeGreaterThan(1, "it was retried until MaxDownTime");
        });
    }

    [Fact]
    public async Task A_refusal_from_EnsureAsync_fails_the_start_at_once()
    {
        var (_, subscriptions) = NewStore();
        var flaky = new FlakySubscriptions(subscriptions) { RefuseEnsure = true };
        var worker = new ProbeWorker(flaky, TimeSpan.FromMinutes(1));

        Exception? fault = null;
        try
        {
            await worker.StartAsync(CancellationToken.None);
            await AsyncWait.UntilAsync(() => worker.ExecuteTask is { IsCompleted: true }, "the refused start to end the worker", Timeout);
            fault = worker.ExecuteTask!.Exception?.InnerException;
        }
        catch (SparkSubscriptionException ex)
        {
            fault = ex; // The refusal came before the first await: StartAsync throws it itself.
        }
        finally
        {
            await worker.StopAsync(CancellationToken.None);
            worker.Dispose();
        }

        fault.Should().BeOfType<SparkSubscriptionException>("a refusal is wrong code or configuration: the start fails");
        flaky.EnsureCalls.Should().Be(1, "a refusal is not retried");
    }

    [Fact]
    public async Task An_unexpected_error_out_of_RunAsync_ends_the_worker_without_a_fault()
    {
        var (_, subscriptions) = NewStore();
        var flaky = new FlakySubscriptions(subscriptions) { RunFailure = new InvalidOperationException("injected by #800's test") };
        var worker = new ProbeWorker(flaky, TimeSpan.FromMinutes(1));

        await RunAsync(worker, async () =>
        {
            await AsyncWait.UntilAsync(() => worker.ExecuteTask is { IsCompleted: true }, "the worker to end on the error", Timeout);

            worker.ExecuteTask!.IsFaulted.Should().BeFalse("an exception out of ExecuteAsync stops the whole host");
            (await worker.NonRecoverable.Task).Should().BeSameAs(flaky.RunFailure);
        });
    }

    // --- Harness --------------------------------------------------------------

    private static (ISparkStore Store, ISparkSubscriptions Subscriptions) NewStore()
    {
        var database = new InMemoryDatabase();
        var values = new InMemoryAtomicValues();
        return (new InMemorySparkStore(database), new InMemorySparkSubscriptions(database, values, new SparkStoreLock(values, TimeProvider.System)));
    }

    private static async Task<string> SeedAsync(ISparkStore store, string name)
    {
        var doc = new FailDoc { Name = name };
        using var session = store.OpenSession();
        await session.StoreAsync(doc);
        await session.SaveChangesAsync();
        return doc.Id!;
    }

    private static async Task RunAsync(ProbeWorker worker, Func<Task> body)
    {
        await worker.StartAsync(CancellationToken.None);
        try
        {
            await body();
        }
        finally
        {
            await worker.StopAsync(CancellationToken.None);
            worker.Dispose();
        }
    }

    /// <summary>Passes every call through, after the failures it was told to inject.</summary>
    private sealed class FlakySubscriptions(ISparkSubscriptions inner) : ISparkSubscriptions
    {
        private int ensureCalls;

        public int EnsureFailures { get; init; }

        public bool RefuseEnsure { get; init; }

        public Exception? RunFailure { get; init; }

        public int EnsureCalls => Volatile.Read(ref ensureCalls);

        public Task EnsureAsync<T>(SparkSubscriptionDefinition<T> definition, CancellationToken cancellationToken = default) where T : class
        {
            var call = Interlocked.Increment(ref ensureCalls);
            if (RefuseEnsure)
                throw new SparkSubscriptionException($"Subscription '{definition.Name}' cannot be created. (Injected by #800's test.)");
            if (call <= EnsureFailures)
                throw new TimeoutException("The store did not answer. (Injected by #800's test.)");
            return inner.EnsureAsync(definition, cancellationToken);
        }

        public Task RunAsync<T>(SparkSubscriptionDefinition<T> definition, SparkSubscriptionRunOptions options,
            Func<SparkSubscriptionBatch<T>, CancellationToken, Task> handler, CancellationToken cancellationToken) where T : class
            => RunFailure is { } failure ? Task.FromException(failure) : inner.RunAsync(definition, options, handler, cancellationToken);

        public Task<IReadOnlyList<string>> GetNamesAsync(CancellationToken cancellationToken = default) => inner.GetNamesAsync(cancellationToken);

        public Task DeleteAsync(string name, CancellationToken cancellationToken = default) => inner.DeleteAsync(name, cancellationToken);
    }
}

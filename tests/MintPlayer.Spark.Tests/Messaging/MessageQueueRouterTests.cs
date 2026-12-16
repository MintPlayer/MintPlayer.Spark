using MintPlayer.Spark.Abstractions.Storage;
using System.Reflection;
using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;
using Newtonsoft.Json;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// The lane pump's plumbing around a message: claim renewal while a handler runs, losing the
/// claim, a failing pump step, and a drain that times out. The intervals are options, so no clock
/// seam is needed — they are simply set small.
/// </summary>
public class MessageQueueRouterTests : MessagingTestDriver
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(20);

    public sealed class Job { public string? Name { get; set; } }

    /// <summary>Runs <see cref="OnHandle"/> for every message, so each test decides what "handling" does.</summary>
    public sealed class JobRecipient : IRecipient<Job>
    {
        public Func<CancellationToken, Task> OnHandle { get; set; } = _ => Task.CompletedTask;
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task HandleAsync(Job message, CancellationToken cancellationToken = default)
        {
            Started.TrySetResult();
            await OnHandle(cancellationToken);
        }
    }

    private sealed class RecordingLogger<T> : ILogger<T>
    {
        public ConcurrentQueue<(LogLevel Level, string Message, Exception? Exception)> Entries { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => Entries.Enqueue((logLevel, formatter(state, exception), exception));

        public bool Has(LogLevel level, string fragment)
            => Entries.Any(e => e.Level == level && e.Message.Contains(fragment, StringComparison.Ordinal));
    }

    private sealed class AllowAll : IMessageTypeAllowList
    {
        public bool IsAllowedMessageType(string? assemblyQualifiedName) => true;
        public bool IsAllowedHandlerType(string? assemblyQualifiedName) => true;
    }

    private static readonly SparkMessagingOptions FastOptions = new()
    {
        ClaimRenewInterval = TimeSpan.FromMilliseconds(20),
        ClaimTtl = TimeSpan.FromMinutes(5),
        HandlerTimeout = TimeSpan.FromMinutes(1),
    };

    private readonly JobRecipient _recipient = new();
    private readonly RecordingLogger<MessageQueueRouter> _log = new();
    private readonly RecordingLogger<MessageProcessor> _processorLog = new();
    private readonly List<IAsyncDisposable> _cleanup = [];

    public override async Task DisposeAsync()
    {
        foreach (var disposable in _cleanup)
            await disposable.DisposeAsync();
        await base.DisposeAsync();
    }

    /// <summary>
    /// A store every call through which fails, as one whose database does not exist does. A proxy rather than a missing
    /// RavenDB database, so the router's handling of a failing store runs on every store (#777).
    /// </summary>
    private static ISparkStore BrokenStore() => DispatchProxy.Create<ISparkStore, UnreachableStore>();

    /// <summary>What <see cref="BrokenStore"/> throws, on every member.</summary>
    public sealed class StoreUnreachableException() : Exception("The store is unreachable.");

    /// <summary>The proxy behind <see cref="BrokenStore"/>; not sealed, as <see cref="DispatchProxy"/> requires.</summary>
    public class UnreachableStore : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) => throw new StoreUnreachableException();
    }

    private MessageQueueRouter NewRouter(
        ISparkStore? processorStore = null, ISparkStore? routerStore = null, SparkMessagingOptions? messagingOptions = null)
    {
        var services = new ServiceCollection();
        services.AddSingleton<IMessageTypeAllowList>(new AllowAll());
        services.AddSingleton<IRecipient<Job>>(_recipient);
        services.AddSingleton<IServiceCollectionAccessor>(new ServiceCollectionAccessor(services));
        services.AddSingleton<MessageRecipientRegistry>();
        var provider = services.BuildServiceProvider();
        _cleanup.Add(provider);

        var options = Options.Create(messagingOptions ?? FastOptions);
        var processor = new MessageProcessor(provider, processorStore ?? Store, options, _processorLog);
        var router = new MessageQueueRouter(processor, routerStore ?? Store, options, _log);
        router.Start(CancellationToken.None);
        _cleanup.Add(router);
        return router;
    }

    private async Task<string> SeedClaimedJobAsync()
    {
        var message = new SparkMessage
        {
            QueueName = "router-tests",
            MessageType = typeof(Job).AssemblyQualifiedName!,
            PayloadJson = JsonConvert.SerializeObject(new Job { Name = "one" }),
            CreatedAtUtc = DateTime.UtcNow,
            MaxAttempts = 3,
            AttemptCount = 1,
            Status = EMessageStatus.Processing,
            OwnerId = MessageClaims.NodeId,
            ClaimExpiresAtUtc = DateTime.UtcNow.AddMinutes(5),
        };
        await SeedAsync(session => session.StoreAsync(message));
        return message.Id!;
    }

    private async Task<SparkMessage> WaitForStatusAsync(string id, EMessageStatus status)
    {
        try
        {
            return await AsyncWait.ForAsync(
                async () =>
                {
                    using var session = OpenSession();
                    return await session.LoadAsync<SparkMessage>(id);
                },
                m => m.Status == status,
                $"message {id} to reach {status}",
                m => $"Status={m?.Status}",
                Timeout);
        }
        catch (TimeoutException ex)
        {
            // #839: the status alone does not say why a message ended Failed. Say what the store holds, with the
            // error each handler stored, and what the processor and the router logged above Information.
            var logged = _processorLog.Entries.Select(e => ("processor", e))
                .Concat(_log.Entries.Select(e => ("router", e)))
                .Where(x => x.e.Level >= LogLevel.Warning)
                .Select(x => $"  {x.Item1} {x.e.Level}: {x.e.Message} {x.e.Exception?.GetType().Name} {x.e.Exception?.Message}");
            throw new TimeoutException(
                ex.Message + Environment.NewLine + await MessageReport.DescribeAsync("messages", Store)
                + Environment.NewLine + "Log:" + Environment.NewLine + string.Join(Environment.NewLine, logged), ex);
        }
    }

    private async Task RouteAndDrainAsync(MessageQueueRouter router, string id, Func<Task> whileRunning)
    {
        await router.RouteAsync("router-tests", id, CancellationToken.None);
        await whileRunning();
        await router.DrainAsync(Timeout);
    }

    [Fact]
    public async Task A_handler_outliving_the_renew_interval_keeps_its_claim_alive()
    {
        var router = NewRouter();
        var id = await SeedClaimedJobAsync();
        _recipient.OnHandle = _ => Task.Delay(300);

        await RouteAndDrainAsync(router, id, () => WaitForStatusAsync(id, EMessageStatus.Completed));

        // Also covers the race at the end: a renewal that lands after the processor saved Completed
        // fails, and must not be reported as a lost claim.
        _log.Entries.Any(e => e.Level >= LogLevel.Warning).Should().BeFalse(
            "renewing our own claim, many times over, is the normal case. Log:\n{0}",
            string.Join("\n", _log.Entries.Select(e => $"{e.Level}: {e.Message} {e.Exception?.GetType().Name}")));
    }

    /// <summary>
    /// The bug: a renewal that throws something other than a cancellation — a transient RavenDB
    /// error — faulted the renewal task, and the <c>finally</c> that awaited it rethrew. The handler
    /// had succeeded and the message was saved Completed, but the pump reported "Pump failed on
    /// message", and a real processing error in the same position would have been replaced by the
    /// renewal's. It also stopped renewing for the rest of the handler's run after one blip.
    /// </summary>
    [Fact]
    public async Task A_failing_claim_renewal_does_not_mask_a_successful_handler()
    {
        var router = NewRouter(routerStore: BrokenStore());
        var id = await SeedClaimedJobAsync();
        _recipient.OnHandle = _ => Task.Delay(300);

        await RouteAndDrainAsync(router, id, () => WaitForStatusAsync(id, EMessageStatus.Completed));

        _log.Has(LogLevel.Error, "Pump for queue").Should().BeFalse(
            "the message was processed successfully; a renewal hiccup is not a pump failure. Log:\n{0}",
            string.Join("\n", _log.Entries.Select(e => $"{e.Level}: {e.Message} {e.Exception?.GetType().Name}")));
        _log.Entries.Any(e => e.Level == LogLevel.Warning && e.Exception is StoreUnreachableException).Should().BeTrue(
            "the failed renewal is still reported, as the warning it is");
    }

    [Fact]
    public async Task Losing_the_claim_mid_handler_is_reported()
    {
        var router = NewRouter();
        var id = await SeedClaimedJobAsync();
        _recipient.OnHandle = async _ =>
        {
            // Another host's sweeper reclaimed the message while this handler was running. The renewal writes the
            // message every 20 ms, and a relational store checks a loaded row's version on save, so the reclaim retries
            // a lost race as a sweeper would (#777; RavenDB's last write wins).
            for (var attempt = 0; ; attempt++)
            {
                try
                {
                    using var session = OpenSession();
                    var message = await session.LoadAsync<SparkMessage>(id);
                    message.OwnerId = "other-node/0002";
                    await session.SaveChangesAsync();
                    break;
                }
                catch (SparkStoreConcurrencyException) when (attempt < 50)
                {
                }
            }

            await AsyncWait.UntilAsync(() => _log.Has(LogLevel.Warning, "Lost the claim"), "the renewal to notice", Timeout);
        };

        await RouteAndDrainAsync(router, id, () => _recipient.Started.Task.WaitAsync(Timeout));

        _log.Has(LogLevel.Warning, "Lost the claim").Should().BeTrue();
    }

    [Fact]
    public async Task A_failure_outside_the_handlers_is_logged_and_the_pump_carries_on()
    {
        // The processor cannot even load the message, so ProcessAsync throws out of the pump step.
        var router = NewRouter(processorStore: BrokenStore());
        var id = await SeedClaimedJobAsync();

        await router.RouteAsync("router-tests", id, CancellationToken.None);
        await AsyncWait.UntilAsync(() => _log.Has(LogLevel.Error, "Pump for queue"), "the pump to log the failure", Timeout);
        await router.RouteAsync("router-tests", id, CancellationToken.None);
        await AsyncWait.UntilAsync(
            () => _log.Entries.Count(e => e.Level == LogLevel.Error) >= 2,
            "the pump to survive and take the next message", Timeout);

        await router.DrainAsync(Timeout);
        router.LaneCount.Should().Be(1);
    }

    [Fact]
    public async Task A_drain_that_times_out_says_so()
    {
        var router = NewRouter();
        var id = await SeedClaimedJobAsync();
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _recipient.OnHandle = _ => release.Task;

        await router.RouteAsync("router-tests", id, CancellationToken.None);
        await _recipient.Started.Task.WaitAsync(Timeout);
        await router.DrainAsync(TimeSpan.FromMilliseconds(50));

        _log.Has(LogLevel.Warning, "did not drain").Should().BeTrue();

        release.SetResult();
        await WaitForStatusAsync(id, EMessageStatus.Completed);
    }

    [Fact]
    public async Task A_queue_with_MaxConcurrency_runs_that_many_messages_at_once()
    {
        var router = NewRouter(messagingOptions: new SparkMessagingOptions
        {
            ClaimRenewInterval = FastOptions.ClaimRenewInterval,
            ClaimTtl = FastOptions.ClaimTtl,
            HandlerTimeout = FastOptions.HandlerTimeout,
            Queues = { ["router-tests"] = new SparkQueueOptions { MaxConcurrency = 2 } },
        });
        var first = await SeedClaimedJobAsync();
        var second = await SeedClaimedJobAsync();
        var running = 0;
        var bothRunning = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _recipient.OnHandle = async _ =>
        {
            if (Interlocked.Increment(ref running) == 2)
                bothRunning.TrySetResult();
            // Each waits for the other: with one pump this never completes and the wait below fails.
            await bothRunning.Task.WaitAsync(Timeout);
        };

        await router.RouteAsync("router-tests", first, CancellationToken.None);
        await router.RouteAsync("router-tests", second, CancellationToken.None);
        await bothRunning.Task.WaitAsync(Timeout);
        await WaitForStatusAsync(first, EMessageStatus.Completed);
        await WaitForStatusAsync(second, EMessageStatus.Completed);
        await router.DrainAsync(Timeout);
    }

    /// <summary>
    /// #839: the claim's renewal never lands inside the owner's save. On a relational store a save of the loaded message
    /// checks the version it was read at. Before the fix a renewal could land in each of a save's three attempts, between
    /// its probe and its write. The save gave up, and a message whose handler had completed was parked as Failed (CI run
    /// 49891066600). Here every save of the processor takes 100 ms while the claim is renewed every millisecond, which
    /// lets a renewal land inside every attempt. On RavenDB the processor's session is last-write-wins and nothing
    /// conflicts.
    /// </summary>
    [Fact]
    public async Task The_claims_renewal_waits_for_the_owners_save()
    {
        var id = await SeedClaimedJobAsync();
        DateTime? seededExpiry;
        using (var session = OpenSession())
            seededExpiry = (await session.LoadAsync<SparkMessage>(id))!.ClaimExpiresAtUtc;
        _recipient.OnHandle = async _ =>
        {
            // The renewal runs: it has written the message before the handler ends, so it also runs during the saves.
            await AsyncWait.ForAsync(
                async () =>
                {
                    using var session = OpenSession();
                    return await session.LoadAsync<SparkMessage>(id);
                },
                m => m!.ClaimExpiresAtUtc > seededExpiry,
                $"the claim on {id} to be renewed",
                m => $"ClaimExpiresAtUtc={m?.ClaimExpiresAtUtc:O}",
                Timeout);
        };
        var router = NewRouter(
            processorStore: BeforeSaveStore.Wrap(Store, () => Task.Delay(TimeSpan.FromMilliseconds(100))),
            messagingOptions: new SparkMessagingOptions
            {
                ClaimRenewInterval = TimeSpan.FromMilliseconds(1),
                ClaimTtl = FastOptions.ClaimTtl,
                HandlerTimeout = FastOptions.HandlerTimeout,
            });

        await router.RouteAsync("router-tests", id, CancellationToken.None);

        var done = await WaitForStatusAsync(id, EMessageStatus.Completed);
        done.Handlers.Should().ContainSingle().Which.Status.Should().Be(EHandlerStatus.Completed);
        _processorLog.Has(LogLevel.Error, "Unexpected error processing message").Should().BeFalse();
        await router.DrainAsync(Timeout);
    }

    /// <summary>A store whose sessions run <c>beforeSave</c> before each save; not sealed, as <see cref="DispatchProxy"/> requires.</summary>
    public class BeforeSaveStore : DispatchProxy
    {
        private ISparkStore inner = null!;
        private Func<Task> beforeSave = null!;

        public static ISparkStore Wrap(ISparkStore inner, Func<Task> beforeSave)
        {
            var proxy = Create<ISparkStore, BeforeSaveStore>();
            var self = (BeforeSaveStore)(object)proxy;
            self.inner = inner;
            self.beforeSave = beforeSave;
            return proxy;
        }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        {
            var result = Forward(inner, targetMethod!, args);
            return targetMethod!.Name == nameof(ISparkStore.OpenSession) ? BeforeSaveSession.Wrap((ISparkSession)result!, beforeSave) : result;
        }

        internal static object? Forward(object target, MethodInfo method, object?[]? args)
        {
            try
            {
                return method.Invoke(target, args);
            }
            catch (TargetInvocationException ex) when (ex.InnerException is not null)
            {
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(ex.InnerException);
                throw;
            }
        }
    }

    /// <summary>The sessions of <see cref="BeforeSaveStore"/>.</summary>
    public class BeforeSaveSession : DispatchProxy
    {
        private ISparkSession inner = null!;
        private Func<Task> beforeSave = null!;

        public static ISparkSession Wrap(ISparkSession inner, Func<Task> beforeSave)
        {
            var proxy = Create<ISparkSession, BeforeSaveSession>();
            var self = (BeforeSaveSession)(object)proxy;
            self.inner = inner;
            self.beforeSave = beforeSave;
            return proxy;
        }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
            => targetMethod!.Name == nameof(ISparkSession.SaveChangesAsync)
                ? SaveAsync(targetMethod, args)
                : BeforeSaveStore.Forward(inner, targetMethod, args);

        private async Task SaveAsync(MethodInfo method, object?[]? args)
        {
            await beforeSave();
            await (Task)BeforeSaveStore.Forward(inner, method, args)!;
        }
    }

    [Fact]
    public async Task Draining_a_router_with_no_lanes_returns_at_once()
    {
        var router = NewRouter();

        await router.DrainAsync(Timeout);

        router.StartedLaneCount.Should().Be(0);
    }

    /// <summary>
    /// The router is disposed twice by design: <c>MessageSubscriptionManager.StopAsync</c> calls it,
    /// and so does the container that owns the singleton. When the two overlapped, both passed the
    /// null check, and the second one dereferenced the field the first had just cleared. CI (PR
    /// #485) failed with a <c>NullReferenceException</c> at <c>lifetime.Dispose()</c> while a host
    /// shut down.
    /// </summary>
    [Fact]
    public async Task Concurrent_disposal_is_safe()
    {
        for (var round = 0; round < 200; round++)
        {
            var router = NewRouter();
            using var go = new ManualResetEventSlim();

            var disposers = Enumerable.Range(0, 8)
                .Select(_ => Task.Run(async () => { go.Wait(); await router.DisposeAsync(); }))
                .ToArray();
            go.Set();

            var act = () => Task.WhenAll(disposers);
            await act.Should().NotThrowAsync();
        }
    }
}

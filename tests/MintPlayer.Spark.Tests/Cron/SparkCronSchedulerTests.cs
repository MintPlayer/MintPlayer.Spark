using System.Collections.Concurrent;
using System.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Cron;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Cron;

/// <summary>
/// Exercises <see cref="SparkCronScheduler"/> against the test database's store: the end-to-end run loop
/// (with a once-per-second schedule), the empty-registry early-out, error isolation when a job
/// throws or has an invalid expression, the concurrent-run path, and the atomic-value claim
/// used for cluster-wide exactly-once execution, on every store (#777).
/// </summary>
public class SparkCronSchedulerTests : SparkTestDriver
{
    /// <summary>The store's atomic values, which hold the claims.</summary>
    private ISparkAtomicValues AtomicValues => Services.GetRequiredService<ISparkAtomicValues>();

    private sealed class TestBuilder : ISparkBuilder
    {
        public IServiceCollection Services { get; } = new ServiceCollection();
        public IConfiguration? Configuration => null;
        public SparkModuleRegistry Registry { get; } = new();
    }

    /// <summary>A store that cannot be reached: every claim throws, as a missing database's did.</summary>
    private sealed class UnreachableAtomicValues : ISparkAtomicValues
    {
        public Task<SparkAtomicValue?> GetAsync(string key, CancellationToken cancellationToken = default)
            => throw new InvalidOperationException("The store cannot be reached.");

        public Task<SparkAtomicValue?> TryPutAsync(string key, string value, long expectedVersion, CancellationToken cancellationToken = default)
            => throw new InvalidOperationException("The store cannot be reached.");

        public Task<bool> TryDeleteAsync(string key, long expectedVersion, CancellationToken cancellationToken = default)
            => throw new InvalidOperationException("The store cannot be reached.");
    }

    private sealed class RunRecorder
    {
        private readonly ConcurrentBag<string> runs = [];
        public void Record(string name) => runs.Add(name);
        public int Count(string name) => runs.Count(r => r == name);
    }

    // Resolved per run from a DI scope; the constructor dependency proves scope resolution works.
    private sealed class EverySecondJob(RunRecorder recorder) : ISparkCronJob
    {
        public static string CronSchedule => "* * * * * *"; // every second (6-field)
        public Task RunAsync(CancellationToken cancellationToken)
        {
            recorder.Record(nameof(EverySecondJob));
            return Task.CompletedTask;
        }
    }

    private sealed class SiblingJob(RunRecorder recorder) : ISparkCronJob
    {
        public static string CronSchedule => "* * * * * *";
        public Task RunAsync(CancellationToken cancellationToken)
        {
            recorder.Record(nameof(SiblingJob));
            return Task.CompletedTask;
        }
    }

    private sealed class ThrowingJob(RunRecorder recorder) : ISparkCronJob
    {
        public static string CronSchedule => "* * * * * *";
        public Task RunAsync(CancellationToken cancellationToken)
        {
            recorder.Record(nameof(ThrowingJob));
            throw new InvalidOperationException("boom");
        }
    }

    private sealed class ConcurrentJob(RunRecorder recorder) : ISparkCronJob
    {
        public static string CronSchedule => "* * * * * *";
        public static bool AllowConcurrentRuns => true;
        public Task RunAsync(CancellationToken cancellationToken)
        {
            recorder.Record(nameof(ConcurrentJob));
            return Task.CompletedTask;
        }
    }

    // 30 February: a syntactically-valid 5-field expression that never occurs.
    private sealed class NeverOccursJob(RunRecorder recorder) : ISparkCronJob
    {
        public static string CronSchedule => "0 0 30 2 *";
        public Task RunAsync(CancellationToken cancellationToken)
        {
            recorder.Record(nameof(NeverOccursJob));
            return Task.CompletedTask;
        }
    }

    /// <summary>Tracks peak simultaneous executions; each run blocks on <see cref="Gate"/> until released.</summary>
    private sealed class ConcurrencyTracker
    {
        public readonly TaskCompletionSource Gate = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int current;
        private int max;
        public int Max => Volatile.Read(ref max);

        public void Enter()
        {
            var c = Interlocked.Increment(ref current);
            int snapshot;
            while (c > (snapshot = Volatile.Read(ref max)))
                Interlocked.CompareExchange(ref max, c, snapshot);
        }

        public void Exit() => Interlocked.Decrement(ref current);
    }

    // Concurrent job whose runs block until the tracker's gate is released, so overlap accumulates.
    private sealed class BlockingConcurrentJob(ConcurrencyTracker tracker) : ISparkCronJob
    {
        public static string CronSchedule => "* * * * * *";
        public static bool AllowConcurrentRuns => true;
        public async Task RunAsync(CancellationToken cancellationToken)
        {
            tracker.Enter();
            try { await tracker.Gate.Task.WaitAsync(cancellationToken); }
            catch (OperationCanceledException) { }
            finally { tracker.Exit(); }
        }
    }

    private SparkCronScheduler BuildScheduler(
        RunRecorder recorder,
        Action<ISparkCronBuilder> configure,
        LogRecorder? log = null,
        ISparkAtomicValues? atomicValues = null,
        params CronJobDescriptor[] handBuilt)
    {
        var builder = new TestBuilder();
        builder.Services.AddLogging(logging =>
        {
            logging.SetMinimumLevel(LogLevel.Debug);
            if (log is not null)
                logging.AddProvider(log);
        });
        builder.Services.AddSingleton(recorder);
        builder.Services.AddStoreOf(Services);
        if (atomicValues is not null)
            builder.Services.AddSingleton(atomicValues);
        builder.AddCron(configure);

        var provider = builder.Services.BuildServiceProvider();

        // Descriptors AddJob would have refused. The scheduler reads the registry when it starts,
        // so adding them here, before StartAsync, is the same as having registered them.
        var registry = provider.GetRequiredService<SparkCronJobRegistry>();
        foreach (var descriptor in handBuilt)
            registry.Add(descriptor);

        return provider.GetServices<IHostedService>().OfType<SparkCronScheduler>().Single();
    }

    /// <summary>Captures every log line, so a test can wait on the branch it drives.</summary>
    private sealed class LogRecorder : ILoggerProvider
    {
        private readonly ConcurrentQueue<(LogLevel Level, string Message)> entries = new();

        public bool Has(LogLevel level, string fragment)
            => entries.Any(e => e.Level == level && e.Message.Contains(fragment, StringComparison.Ordinal));

        public ILogger CreateLogger(string categoryName) => new Logger(entries);
        public void Dispose() { }

        private sealed class Logger(ConcurrentQueue<(LogLevel, string)> entries) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                => entries.Enqueue((logLevel, formatter(state, exception)));
        }
    }

    /// <summary>Runs until cancelled, so a stop always lands mid-run.</summary>
    private sealed class LongRunningJob(RunRecorder recorder) : ISparkCronJob
    {
        public static string CronSchedule => "* * * * * *";
        public async Task RunAsync(CancellationToken cancellationToken)
        {
            recorder.Record(nameof(LongRunningJob));
            await Task.Delay(Timeout.Infinite, cancellationToken);
        }
    }

    [Fact]
    public async Task A_hand_built_descriptor_with_an_invalid_expression_disables_only_its_loop()
    {
        var recorder = new RunRecorder();
        var log = new LogRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<SiblingJob>(), log,
            handBuilt: new CronJobDescriptor(typeof(EverySecondJob), "broken", "not a cron expression", false));

        await scheduler.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(() => recorder.Count(nameof(SiblingJob)) > 0, "the valid sibling to run", TimeSpan.FromSeconds(8));
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }

        log.Has(LogLevel.Warning, "Invalid cron expression 'not a cron expression'").Should().BeTrue();
        recorder.Count(nameof(EverySecondJob)).Should().Be(0);
    }

    /// <summary>
    /// Another node has already claimed a later occurrence — a legitimate value, within the skew
    /// window — so every local occurrence up to it is skipped rather than run a second time.
    /// </summary>
    [Fact]
    public async Task Occurrences_another_node_already_claimed_are_skipped()
    {
        await AtomicValues.TryPutAsync($"cron/{nameof(EverySecondJob)}", DateTime.UtcNow.AddHours(1).ToString("O"), 0);
        var recorder = new RunRecorder();
        var log = new LogRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<EverySecondJob>(), log);

        await scheduler.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(() => log.Has(LogLevel.Debug, "already claimed"), "an occurrence to be skipped", TimeSpan.FromSeconds(8));
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }

        recorder.Count(nameof(EverySecondJob)).Should().Be(0, "every occurrence in the next hour belongs to the other node");
    }

    [Fact]
    public async Task A_claim_that_cannot_be_made_skips_the_run_and_the_loop_survives()
    {
        var recorder = new RunRecorder();
        var log = new LogRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<EverySecondJob>(), log, new UnreachableAtomicValues());

        await scheduler.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(() => log.Has(LogLevel.Error, "Failed to claim occurrence"), "a failed claim", TimeSpan.FromSeconds(8));
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }

        recorder.Count(nameof(EverySecondJob)).Should().Be(0, "an unclaimed occurrence must not run");
        scheduler.ExecuteTask!.IsCompletedSuccessfully.Should().BeTrue();
    }

    [Fact]
    public async Task Stopping_mid_run_is_a_graceful_shutdown_not_a_job_failure()
    {
        var recorder = new RunRecorder();
        var log = new LogRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<LongRunningJob>(), log);

        await scheduler.StartAsync(CancellationToken.None);
        await AsyncWait.UntilAsync(() => recorder.Count(nameof(LongRunningJob)) > 0, "the job to start", TimeSpan.FromSeconds(8));
        await scheduler.StopAsync(CancellationToken.None);

        scheduler.ExecuteTask!.IsCompletedSuccessfully.Should().BeTrue();
        log.Has(LogLevel.Error, "threw an exception").Should().BeFalse();
    }

    /// <summary>
    /// A claim value written without the round-trip "O" format is still read as a time: one with
    /// no zone is taken as UTC, one with an offset is converted. Both far-future values here are
    /// poison and must be reclaimed.
    /// </summary>
    [Theory]
    [InlineData("yyyy-MM-ddTHH:mm:ss")]
    [InlineData("yyyy-MM-ddTHH:mm:sszzz")]
    public async Task A_claim_value_in_another_time_format_is_still_judged_as_a_time(string format)
    {
        const string job = "format-test";
        await AtomicValues.TryPutAsync($"cron/{job}", DateTimeOffset.Now.AddDays(3).ToString(format, System.Globalization.CultureInfo.InvariantCulture), 0);

        var occurrence = DateTime.UtcNow;
        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, job, occurrence, CancellationToken.None)).Should().BeTrue();

        var stored = (await AtomicValues.GetAsync($"cron/{job}"))!;
        stored.Value.Should().Be(occurrence.ToString("O"));
    }

    [Fact]
    public async Task Runs_a_scheduled_job_resolved_from_a_DI_scope()
    {
        var recorder = new RunRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<EverySecondJob>());

        await scheduler.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => recorder.Count(nameof(EverySecondJob)) > 0,
                "the every-second job to fire at least once",
                TimeSpan.FromSeconds(8));
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task Returns_immediately_when_no_jobs_are_registered()
    {
        var scheduler = BuildScheduler(new RunRecorder(), _ => { });

        // Empty registry → ExecuteAsync logs and returns; start/stop must complete cleanly.
        await scheduler.StartAsync(CancellationToken.None);
        await scheduler.StopAsync(CancellationToken.None);
    }

    [Fact]
    public async Task A_throwing_job_is_isolated_and_does_not_stop_the_schedule()
    {
        var recorder = new RunRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<ThrowingJob>());

        await scheduler.StartAsync(CancellationToken.None);
        // It should attempt the run (recorded) and the scheduler should survive the exception,
        // running it again on the next occurrence.
        try
        {
            // No explicit bound: this is the only wait here that needs TWO occurrences of a
            // once-a-second schedule, so it starts a second behind the others and then pays the same
            // per-run cost twice (a compare-exchange round trip each). The 8s the single-occurrence
            // waits use left it about a quarter of their headroom, which is enough in isolation and
            // not enough under a full-suite run — it timed out at 8s and passed on its own.
            // AsyncWait's 20s default is a failure bound, not a performance assertion: it returns as
            // soon as the condition holds, so a looser bound costs nothing on the happy path.
            await AsyncWait.UntilAsync(
                () => recorder.Count(nameof(ThrowingJob)) >= 2,
                "the throwing job to run twice — a thrown exception must be caught so the schedule keeps firing");
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task A_never_occurring_schedule_disables_only_its_own_loop()
    {
        var recorder = new RunRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron
            .AddJob<NeverOccursJob>()    // 30 Feb — valid syntax, no future occurrence → loop disabled
            .AddJob<SiblingJob>());      // every second — keeps running

        await scheduler.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => recorder.Count(nameof(SiblingJob)) > 0,
                "the valid sibling job to keep running alongside the never-occurring one",
                TimeSpan.FromSeconds(8));
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }

        recorder.Count(nameof(NeverOccursJob)).Should().Be(0, "a never-occurring schedule must never fire");
    }

    [Fact]
    public async Task A_concurrent_job_that_overruns_is_capped_at_the_max_in_flight()
    {
        var tracker = new ConcurrencyTracker();
        var log = new LogRecorder();
        var builder = new TestBuilder();
        builder.Services.AddLogging(logging => logging.AddProvider(log));
        builder.Services.AddSingleton(tracker);
        builder.Services.AddStoreOf(Services);
        builder.AddCron(cron => cron.AddJob<BlockingConcurrentJob>());
        var scheduler = builder.Services.BuildServiceProvider()
            .GetServices<IHostedService>().OfType<SparkCronScheduler>().Single();

        await scheduler.StartAsync(CancellationToken.None);
        // Every-second occurrences each start a run that blocks; in-flight count climbs to the cap
        // and then plateaus (further occurrences are shed) rather than growing unbounded.
        try
        {
            // Deliberately generous. Reaching the cap needs MaxConcurrentRunsPerJob (10) separate
            // once-per-second occurrences, each claimed through the store's atomic values — so
            // ~10s at best, and longer whenever a claim is slow enough that a second's occurrence
            // is missed. Under the full suite, which runs hundreds of per-test databases against
            // one server, 30s was only a 3x margin and the wait timed out.
            //
            // UntilAsync polls and returns the instant the condition holds, so the timeout is a
            // FAILURE bound, not a success bound: raising it costs a passing run nothing and only
            // changes how long a genuinely broken cap takes to report.
            await AsyncWait.UntilAsync(
                () => tracker.Max >= SparkCronScheduler.MaxConcurrentRunsPerJob,
                "concurrent occurrences to accumulate up to the cap",
                TimeSpan.FromMinutes(2));

            // And the next occurrence is shed, not queued: one more second, still blocked.
            await AsyncWait.UntilAsync(
                () => log.Has(LogLevel.Warning, "concurrent runs already in flight"),
                "an occurrence beyond the cap to be shed",
                TimeSpan.FromMinutes(1));
        }
        finally
        {
            tracker.Gate.TrySetResult(); // release blocked runs so shutdown is quick
            await scheduler.StopAsync(CancellationToken.None);
        }

        tracker.Max.Should().Be(SparkCronScheduler.MaxConcurrentRunsPerJob,
            "in-flight concurrent runs must never exceed the cap");
    }

    [Fact]
    public async Task A_poisoned_far_future_claim_value_is_reclaimed_not_honored()
    {
        var ct = CancellationToken.None;
        const string key = "cron/poison-test";

        // Simulate a corrupted/maliciously-written claim: a far-future timestamp that would otherwise
        // (>= ordinal comparison) suppress every real occurrence forever.
        await AtomicValues.TryPutAsync(key, new DateTime(9999, 1, 1, 0, 0, 0, DateTimeKind.Utc).ToString("O"), 0, ct);

        var occurrence = DateTime.UtcNow;
        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, "poison-test", occurrence, ct))
            .Should().BeTrue("a far-future poison value must be reclaimed, not honored as a prior claim");

        var stored = (await AtomicValues.GetAsync(key, ct))!;
        stored.Value.Should().Be(occurrence.ToString("O"), "the legitimate occurrence must overwrite the poison value");
    }

    [Fact]
    public async Task An_unparseable_claim_value_is_reclaimed_not_honored()
    {
        var ct = CancellationToken.None;
        const string key = "cron/garbage-test";

        await AtomicValues.TryPutAsync(key, "not-a-timestamp", 0, ct);

        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, "garbage-test", DateTime.UtcNow, ct))
            .Should().BeTrue("an unparseable claim value must be treated as unclaimed and reclaimed");
    }

    [Fact]
    public async Task A_job_that_allows_concurrent_runs_is_dispatched()
    {
        var recorder = new RunRecorder();
        var scheduler = BuildScheduler(recorder, cron => cron.AddJob<ConcurrentJob>());

        await scheduler.StartAsync(CancellationToken.None);
        try
        {
            await AsyncWait.UntilAsync(
                () => recorder.Count(nameof(ConcurrentJob)) > 0,
                "the concurrent job to fire at least once",
                TimeSpan.FromSeconds(8));
        }
        finally
        {
            await scheduler.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public async Task Claiming_an_occurrence_is_exactly_once_and_monotonic()
    {
        var ct = CancellationToken.None;
        var occ1 = new DateTime(2030, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var occ2 = occ1.AddMinutes(1);

        // First claim of an occurrence wins.
        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, "claim-test", occ1, ct))
            .Should().BeTrue();

        // Re-claiming the same occurrence is rejected (already claimed by "this/another node").
        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, "claim-test", occ1, ct))
            .Should().BeFalse();

        // A later occurrence advances the claim.
        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, "claim-test", occ2, ct))
            .Should().BeTrue();

        // An earlier (stale) occurrence is rejected once a later one is recorded.
        (await SparkCronScheduler.TryClaimOccurrenceAsync(AtomicValues, "claim-test", occ1, ct))
            .Should().BeFalse();
    }
}

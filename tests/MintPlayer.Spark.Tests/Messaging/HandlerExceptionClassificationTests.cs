using System.Reflection;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Services;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800 S4 and D12: what a handler's exception asks of messaging, recognised through every wrapper. Reflection wraps a
/// synchronous throw in a <see cref="TargetInvocationException"/>, a blocking wait or a parallel loop wraps in an
/// <see cref="AggregateException"/>, and a library wraps in an exception of its own.
/// <list type="bullet">
/// <item>A <see cref="NonRetryableException"/> anywhere wins: retrying runs into it again.</item>
/// <item>A <see cref="RetryAfterException"/> is "come back later" only when nothing else failed; then the longest hint.</item>
/// <item>A cancellation anywhere is a cancellation. Which token was cancelled decides what it means, in the processor:
/// the stopping token's is an uncharged shutdown, <c>HandlerTimeout</c>'s is the pair running out of time (charged), and
/// neither (the handler's own, an HTTP client's timeout) is an ordinary failure.</item>
/// </list>
/// </summary>
public class HandlerExceptionClassificationTests
{
    private static Exception Invoked(Exception inner) => new TargetInvocationException(inner);

    private static Exception Wrapped(Exception inner) => new InvalidOperationException("a library's own wrapper", inner);

    private static Exception All(params Exception[] inner) => new AggregateException(inner);

    private static Exception Never() => new NonRetryableException("never again");

    private static Exception Later(int seconds) => new RetryAfterException(TimeSpan.FromSeconds(seconds), $"later {seconds}");

    private static Exception Failure() => new HttpRequestException("the connection was reset");

    /// <summary>A wrapper chain deeper than any real one: the classification stops following it at its bound.</summary>
    private static Exception WrappedTimes(int times, Exception inner)
    {
        for (var i = 0; i < times; i++)
            inner = Wrapped(inner);
        return inner;
    }

    // HandlerFailureKind is internal, and a public theory cannot take it: the table names it.
    private const string Failed = nameof(HandlerFailureKind.Failed);
    private const string NonRetryable = nameof(HandlerFailureKind.NonRetryable);
    private const string RetryAfter = nameof(HandlerFailureKind.RetryAfter);

    /// <summary>Name, the exception, what it asks for, and the hint in seconds for a retry-after.</summary>
    public static TheoryData<string, Func<Exception>, string, int> Table => new()
    {
        { "non-retryable", Never, NonRetryable, 0 },
        { "non-retryable, invoked", () => Invoked(Never()), NonRetryable, 0 },
        { "non-retryable, wrapped", () => Wrapped(Never()), NonRetryable, 0 },
        { "non-retryable, wrapped and invoked", () => Invoked(Wrapped(Never())), NonRetryable, 0 },
        { "non-retryable, wrapped twice", () => Wrapped(Wrapped(Never())), NonRetryable, 0 },
        { "non-retryable, aggregated", () => All(Never()), NonRetryable, 0 },
        { "non-retryable, aggregated after a failure", () => All(Failure(), Never()), NonRetryable, 0 },
        { "non-retryable, aggregated twice", () => All(All(Never())), NonRetryable, 0 },
        { "non-retryable, aggregated after a failure and invoked", () => Invoked(All(Failure(), Never())), NonRetryable, 0 },
        { "non-retryable, inside a retry-after", () => new RetryAfterException(TimeSpan.FromSeconds(5), "later", Never()), NonRetryable, 0 },
        { "non-retryable beside a retry-after", () => All(Later(30), Never()), NonRetryable, 0 },
        { "non-retryable, aggregated inside a wrapper", () => Wrapped(All(Failure(), Never())), NonRetryable, 0 },
        { "non-retryable, past the depth followed", () => WrappedTimes(40, Never()), Failed, 0 },
        { "retry-after", () => Later(120), RetryAfter,120 },
        { "retry-after, invoked", () => Invoked(Later(120)), RetryAfter,120 },
        { "retry-after, wrapped", () => Wrapped(Later(120)), RetryAfter,120 },
        { "retry-after, wrapped twice", () => Wrapped(Wrapped(Later(120))), RetryAfter,120 },
        { "retry-after, aggregated", () => All(Later(60)), RetryAfter,60 },
        { "retry-after, two aggregated: the longest", () => All(Later(30), Later(90)), RetryAfter,90 },
        { "retry-after, aggregated inside a wrapper", () => Wrapped(All(Later(45))), RetryAfter,45 },
        { "retry-after before a failure", () => All(Later(30), Failure()), Failed, 0 },
        { "retry-after after a failure", () => All(Failure(), Later(30)), Failed, 0 },
        { "failure", Failure, Failed, 0 },
        { "failure, invoked", () => Invoked(Failure()), Failed, 0 },
        { "failure, wrapped", () => Wrapped(Failure()), Failed, 0 },
        { "two failures, aggregated", () => All(Failure(), new IOException("the disk is full")), Failed, 0 },
    };

    [Theory]
    [MemberData(nameof(Table))]
    public void A_handler_exception_asks_for_what_its_innermost_meaning_says(string name, Func<Exception> exception, string kind, int seconds)
    {
        var failure = HandlerExceptions.Classify(exception());

        failure.Kind.ToString().Should().Be(kind, name);
        if (kind == RetryAfter)
        {
            failure.RetryAfter.Should().Be(TimeSpan.FromSeconds(seconds), name);
            failure.Cause.Should().BeOfType<RetryAfterException>(name);
        }
    }

    /// <summary>Name, the exception, and whether it is a cancellation.</summary>
    public static TheoryData<string, Func<Exception>, bool> Cancellations => new()
    {
        { "cancelled", () => new OperationCanceledException(), true },
        { "a task cancelled", () => new TaskCanceledException(), true },
        { "cancelled, invoked", () => Invoked(new OperationCanceledException()), true },
        { "cancelled, aggregated", () => All(new OperationCanceledException()), true },
        { "cancelled beside the teardown it caused", () => All(new TaskCanceledException(), new ObjectDisposedException("session")), true },
        { "cancelled, wrapped", () => Wrapped(new OperationCanceledException()), true },
        { "failure", Failure, false },
        { "a timeout, wrapped", () => Wrapped(new TimeoutException()), false },
        { "two failures, aggregated", () => All(Failure(), new IOException("the disk is full")), false },
    };

    [Theory]
    [MemberData(nameof(Cancellations))]
    public void A_cancellation_is_recognised_through_every_wrapper(string name, Func<Exception> exception, bool cancellation)
        => HandlerExceptions.IsCancellation(exception()).Should().Be(cancellation, name);

    [Fact]
    public void The_cause_of_a_failure_is_the_handler_own_exception_not_reflection_wrapper()
    {
        var thrown = Failure();

        HandlerExceptions.Classify(Invoked(thrown)).Cause.Should().BeSameAs(thrown);
        HandlerExceptions.Unwrap(Invoked(thrown)).Should().BeSameAs(thrown);
        HandlerExceptions.Unwrap(All(thrown)).Should().BeSameAs(thrown, "one exception, aggregated, is that exception");
    }

    [Fact]
    public void Several_exceptions_stay_together_in_their_aggregate_without_reflection_wrapper()
    {
        var several = All(Failure(), new IOException("the disk is full"));

        HandlerExceptions.Unwrap(Invoked(several)).Should().BeSameAs(several);
        HandlerExceptions.Classify(Invoked(several)).Cause.Should().BeSameAs(several);
    }
}

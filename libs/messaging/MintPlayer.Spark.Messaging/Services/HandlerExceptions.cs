using System.Reflection;
using MintPlayer.Spark.Messaging.Abstractions;

namespace MintPlayer.Spark.Messaging.Services;

/// <summary>What a handler's exception asks of messaging (#800 D12).</summary>
internal enum HandlerFailureKind
{
    /// <summary>An ordinary failure: the pair is charged an attempt and retried with the queue's backoff.</summary>
    Failed,

    /// <summary>A <see cref="NonRetryableException"/>: the pair is dead-lettered at once.</summary>
    NonRetryable,

    /// <summary>A <see cref="RetryAfterException"/>: the pair is parked for the hint, at a fraction of an attempt.</summary>
    RetryAfter,
}

/// <param name="Kind">What the exception asks for.</param>
/// <param name="Cause">The exception to log and record: the handler's own, or the <see cref="RetryAfterException"/>.</param>
/// <param name="RetryAfter">The hint of a <see cref="HandlerFailureKind.RetryAfter"/>.</param>
internal readonly record struct HandlerFailure(HandlerFailureKind Kind, Exception Cause, TimeSpan RetryAfter = default);

/// <summary>
/// #800 D12: the one reading of a handler's exception, through every wrapper. Reflection wraps a synchronous throw in a
/// <see cref="TargetInvocationException"/>, a blocking wait or a parallel loop wraps in an <see cref="AggregateException"/>,
/// and a library wraps in an exception of its own. <c>HandlerExceptionClassificationTests</c> pins the table.
/// </summary>
internal static class HandlerExceptions
{
    /// <summary>How deep a wrapper chain is followed: further than any real one, and a cycle cannot hang the processor.</summary>
    private const int MaxDepth = 32;

    /// <summary>
    /// A <see cref="NonRetryableException"/> anywhere wins, because a retry runs into it again. A
    /// <see cref="RetryAfterException"/> means "come back later" only when every exception the handler threw carries one,
    /// and then the longest hint counts. Anything else is an ordinary failure.
    /// </summary>
    internal static HandlerFailure Classify(Exception exception)
    {
        var thrown = Thrown(exception);
        foreach (var one in thrown)
        {
            if (Find<NonRetryableException>(one) is not null)
                return new(HandlerFailureKind.NonRetryable, one);
        }

        RetryAfterException? longest = null;
        foreach (var one in thrown)
        {
            if (Find<RetryAfterException>(one) is not { } retryAfter)
                return new(HandlerFailureKind.Failed, Unwrap(exception));
            if (longest is null || retryAfter.Delay > longest.Delay)
                longest = retryAfter;
        }

        return longest is null
            ? new(HandlerFailureKind.Failed, Unwrap(exception))
            : new(HandlerFailureKind.RetryAfter, longest, longest.Delay);
    }

    /// <summary>
    /// Whether a cancellation is among what the handler threw, wrapped or not. Which token was cancelled decides what that
    /// means, and the processor asks that itself.
    /// </summary>
    internal static bool IsCancellation(Exception exception)
        => Thrown(exception).Any(one => Find<OperationCanceledException>(one) is not null);

    /// <summary>
    /// The handler's own exception, without reflection's <see cref="TargetInvocationException"/>; one exception aggregated
    /// is that exception. Several stay together in their <see cref="AggregateException"/>.
    /// </summary>
    internal static Exception Unwrap(Exception exception)
    {
        var thrown = Thrown(exception);
        if (thrown.Count == 1)
            return thrown[0];

        var depth = 0;
        while (exception is TargetInvocationException { InnerException: { } invoked } && depth++ < MaxDepth)
            exception = invoked;
        return exception;
    }

    /// <summary>What the handler threw: reflection's wrapper removed, and every aggregate opened.</summary>
    private static List<Exception> Thrown(Exception exception)
    {
        var thrown = new List<Exception>();
        Collect(exception, 0);
        return thrown;

        void Collect(Exception one, int depth)
        {
            if (depth < MaxDepth && one is TargetInvocationException { InnerException: { } invoked })
            {
                Collect(invoked, depth + 1);
                return;
            }
            if (depth < MaxDepth && one is AggregateException { InnerExceptions.Count: > 0 } all)
            {
                foreach (var inner in all.InnerExceptions)
                    Collect(inner, depth + 1);
                return;
            }
            thrown.Add(one);
        }
    }

    /// <summary>The first <typeparamref name="T"/> in the exception or anything it wraps, through every aggregate.</summary>
    private static T? Find<T>(Exception exception) where T : Exception
    {
        var pending = new Stack<(Exception Exception, int Depth)>();
        pending.Push((exception, 0));
        while (pending.TryPop(out var next))
        {
            if (next.Exception is T found)
                return found;
            if (next.Depth >= MaxDepth)
                continue;
            if (next.Exception is AggregateException all)
            {
                for (var i = all.InnerExceptions.Count - 1; i >= 0; i--)
                    pending.Push((all.InnerExceptions[i], next.Depth + 1));
            }
            else if (next.Exception.InnerException is { } inner)
            {
                pending.Push((inner, next.Depth + 1));
            }
        }
        return null;
    }
}

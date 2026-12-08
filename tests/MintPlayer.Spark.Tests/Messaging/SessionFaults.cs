using System.Collections.Concurrent;
using System.Reflection;
using System.Runtime.ExceptionServices;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// #800 S3: a store-neutral fault seam for sessions. Wraps a store; every session it opens forwards each call to a real
/// session of that store, and fails only the calls a test arms. Register it as the <see cref="ISparkStore"/> the code under
/// test resolves, after the store's own registrations.
/// <para>
/// A failure is an <see cref="InjectedStoreException"/>, which none of the code under test knows: it stands for any
/// store error the code did not expect. An async member fails with a faulted task, as a store's would.
/// </para>
/// </summary>
public sealed class SessionFaults(ISparkStore inner) : ISparkStore
{
    private readonly ConcurrentDictionary<string, int> loads = new(StringComparer.Ordinal);
    private readonly ConcurrentQueue<string> failed = new();
    private volatile Rule? rule;
    private string? target;

    /// <summary>The calls that were made to fail, as <c>Method(id)</c>, in order.</summary>
    public IReadOnlyCollection<string> Failed => failed;

    /// <summary>The document whose sessions break, once one reached its <c>fromLoad</c>th load.</summary>
    public string? Target => Volatile.Read(ref target);

    /// <summary>
    /// From the <paramref name="fromLoad"/>th <c>LoadAsync</c> of one document on (counted over every session, from 1),
    /// the session that loads it is broken: that load and every later call on that session fail, as on a store that went
    /// away mid-message. The document is <paramref name="id"/>, or with none the first document loaded
    /// <paramref name="fromLoad"/> times, for a test that cannot know an id in advance. Until <see cref="Heal"/>.
    /// </summary>
    public void BreakSessionsLoading(string? id, int fromLoad)
    {
        loads.Clear();
        Volatile.Write(ref target, id);
        rule = new Rule(fromLoad);
    }

    /// <summary>The next <c>SaveChangesAsync</c>, on any session, fails once. Can be called from inside a handler.</summary>
    public void FailNextSave() => Interlocked.Increment(ref saveFailures);

    /// <summary>Stops failing: sessions opened from now on, and sessions already broken, work again.</summary>
    public void Heal()
    {
        rule = null;
        Volatile.Write(ref saveFailures, 0);
    }

    private int saveFailures;

    private bool TakeSaveFailure()
    {
        while (true)
        {
            var pending = Volatile.Read(ref saveFailures);
            if (pending <= 0)
                return false;
            if (Interlocked.CompareExchange(ref saveFailures, pending - 1, pending) == pending)
                return true;
        }
    }

    public string ProviderName => inner.ProviderName;

    public SparkStoreCapabilities Capabilities => inner.Capabilities;

    public ISparkSession OpenSession()
    {
        var proxy = DispatchProxy.Create<ISparkSession, FaultingSession>();
        ((FaultingSession)(object)proxy).Attach(inner.OpenSession(), this);
        return proxy;
    }

    public string GetCollectionName(Type type) => inner.GetCollectionName(type);

    public Task<bool> WaitForConsistencyAsync(
        ISparkSession? session, IReadOnlyCollection<string> collections, TimeSpan bound,
        Action<Exception, string, TimeSpan>? onUnfinished, CancellationToken cancellationToken)
        => inner.WaitForConsistencyAsync(
            session is FaultingSession faulting ? faulting.Inner : session, collections, bound, onUnfinished, cancellationToken);

    /// <summary>Whether this call fails, and whether it breaks its session.</summary>
    private bool ShouldFail(MethodInfo method, object?[]? args, ref bool broken)
    {
        if (method.Name == nameof(ISparkSession.SaveChangesAsync) && TakeSaveFailure())
            return true;
        if (rule is not { } armed)
            return false;
        if (broken)
            return true;

        if (method.Name != nameof(ISparkSession.LoadAsync) || args?.OfType<string>().FirstOrDefault() is not { } id)
            return false;

        var known = Target;
        if (known is not null && known != id)
            return false;

        var count = loads.AddOrUpdate(id, 1, (_, n) => n + 1);
        if (count < armed.FromLoad)
            return false;
        if (known is null && Interlocked.CompareExchange(ref target, id, null) is { } other && other != id)
            return false; // Another document got there first.

        broken = true;
        return true;
    }

    private void Record(MethodInfo method, object?[]? args)
        => failed.Enqueue($"{method.Name}({args?.OfType<string>().FirstOrDefault()})");

    private sealed record Rule(int FromLoad);

    /// <summary>The proxy behind each session; public and not sealed, as <see cref="DispatchProxy"/> requires.</summary>
    public class FaultingSession : DispatchProxy
    {
        private ISparkSession inner = null!;
        private SessionFaults faults = null!;
        private bool broken;

        internal ISparkSession Inner => inner;

        internal void Attach(ISparkSession session, SessionFaults owner)
        {
            inner = session;
            faults = owner;
        }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        {
            ArgumentNullException.ThrowIfNull(targetMethod);

            // Disposing always works: a test's fault must not leak the real session.
            if (targetMethod.Name != nameof(IDisposable.Dispose) && faults.ShouldFail(targetMethod, args, ref broken))
            {
                faults.Record(targetMethod, args);
                return Fail(targetMethod.ReturnType, new InjectedStoreException($"{targetMethod.Name} failed. (Injected by #800's test.)"));
            }

            try
            {
                return targetMethod.Invoke(inner, args);
            }
            catch (TargetInvocationException ex) when (ex.InnerException is not null)
            {
                ExceptionDispatchInfo.Capture(ex.InnerException).Throw();
                throw;
            }
        }

        private static object? Fail(Type returnType, Exception error)
        {
            if (returnType == typeof(Task))
                return Task.FromException(error);
            if (returnType.IsGenericType && returnType.GetGenericTypeDefinition() == typeof(Task<>))
            {
                var fromException = typeof(Task).GetMethods()
                    .Single(m => m.Name == nameof(Task.FromException) && m.IsGenericMethodDefinition)
                    .MakeGenericMethod(returnType.GetGenericArguments()[0]);
                return fromException.Invoke(null, [error]);
            }
            throw error;
        }
    }
}

/// <summary>The store error <see cref="SessionFaults"/> injects: one the code under test cannot have expected.</summary>
public sealed class InjectedStoreException(string message) : Exception(message);

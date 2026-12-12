using System.Reflection;
using System.Runtime.ExceptionServices;
using MintPlayer.Spark.Abstractions.Storage;

namespace CodeCoverage.Tests;

/// <summary>
/// A session whose every save throws, and which otherwise is the session it wraps (#777 M6, apps PRD D16): the store-neutral
/// twin of a RavenDB <c>OnBeforeStore</c> handler that throws. It gives a test the shape of a session already unusable when
/// the code under test reports through it.
/// </summary>
public class FaultingSparkSession : DispatchProxy
{
    private ISparkSession inner = null!;
    private Exception fault = null!;

    /// <summary><paramref name="inner"/>, with <see cref="ISparkSession.SaveChangesAsync"/> failing with <paramref name="fault"/>.</summary>
    public static ISparkSession Over(ISparkSession inner, Exception fault)
    {
        var session = Create<ISparkSession, FaultingSparkSession>();
        var proxy = (FaultingSparkSession)(object)session;
        proxy.inner = inner;
        proxy.fault = fault;
        return session;
    }

    protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
    {
        ArgumentNullException.ThrowIfNull(targetMethod);
        if (targetMethod.Name == nameof(ISparkSession.SaveChangesAsync))
            return Task.FromException(fault);
        try
        {
            return targetMethod.Invoke(inner, args);
        }
        catch (TargetInvocationException ex) when (ex.InnerException is not null)
        {
            ExceptionDispatchInfo.Throw(ex.InnerException);
            throw;
        }
    }
}

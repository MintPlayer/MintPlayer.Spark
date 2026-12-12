using System.Reflection;

namespace CodeCoverage.Tests;

/// <summary>
/// A dependency the code under test must never reach: every member throws. It stands where a test used to register
/// <c>null</c>, which the generated constructors refuse since MintPlayer.SourceGenerators 14 (#776), and it says which
/// dependency was reached instead of failing with a <see cref="NullReferenceException"/>.
/// </summary>
public class Tripwire<T> : DispatchProxy where T : class
{
    /// <summary>A <typeparamref name="T"/> whose every member throws <see cref="InvalidOperationException"/>.</summary>
    public static T Create() => Create<T, Tripwire<T>>();

    protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        => throw new InvalidOperationException($"{typeof(T).Name}.{targetMethod?.Name} was reached: this test says nothing may touch it.");
}

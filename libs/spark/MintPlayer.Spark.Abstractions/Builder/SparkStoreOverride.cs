namespace MintPlayer.Spark.Abstractions.Builder;

/// <summary>
/// Lets a host that boots an application's own <c>Program</c> choose the store the application runs on (#756 A7). A test
/// runs the application on the database it picks, while the application keeps naming its store in one line,
/// <c>spark.UseRavenDb()</c> or another. Inside <see cref="Use"/>, <c>AddSpark</c> registers the chosen store before the
/// application's configuration runs, and the application's own <c>Use…()</c> call registers nothing.
/// </summary>
/// <remarks>
/// The choice flows with the async context (<see cref="AsyncLocal{T}"/>). It reaches a <c>Program</c> that
/// <c>WebApplicationFactory</c> starts on a thread of its own, and a host booted outside the scope never sees it. A store
/// provider's <c>Use…()</c> asks <see cref="Claims"/> first, and registers nothing when it answers false.
/// </remarks>
public static class SparkStoreOverride
{
    private static readonly AsyncLocal<Scope?> current = new();

    /// <summary>Chooses the store of every <c>AddSpark</c> in this async context, until the result is disposed.</summary>
    /// <param name="useStore">Registers the store, as an application's <c>spark.UseRavenDb()</c> does.</param>
    public static IDisposable Use(Action<ISparkBuilder> useStore)
    {
        ArgumentNullException.ThrowIfNull(useStore);
        var scope = new Scope(useStore, current.Value);
        current.Value = scope;
        return scope;
    }

    /// <summary>Registers the chosen store, when a host chose one. <c>AddSpark</c> calls it before the application's configuration.</summary>
    public static void Apply(ISparkBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        if (current.Value is not { } scope)
            return;
        scope.Registering = true;
        try
        {
            scope.UseStore(builder);
        }
        finally
        {
            scope.Registering = false;
        }
    }

    /// <summary>
    /// Whether a store provider's <c>Use…()</c> registers its store: always, except for the application's own call when a
    /// host chose the store.
    /// </summary>
    public static bool Claims() => current.Value is not { } scope || scope.Registering;

    private sealed class Scope(Action<ISparkBuilder> useStore, Scope? previous) : IDisposable
    {
        public Action<ISparkBuilder> UseStore { get; } = useStore;

        public bool Registering { get; set; }

        public void Dispose() => current.Value = previous;
    }
}

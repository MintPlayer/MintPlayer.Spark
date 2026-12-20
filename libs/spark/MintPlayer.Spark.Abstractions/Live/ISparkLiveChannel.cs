namespace MintPlayer.Spark.Abstractions.Live;

/// <summary>
/// A kind of channel that an application serves over <c>/spark/live</c>, beside the live objects and queries: news of its own, in order, such as
/// "this drawing has a new version". Registered with the generated <c>spark.AddLiveChannels()</c>; a tab follows one with
/// <c>SparkLiveService.watchChannel(kind, key)</c> (<c>docs/guide-live-updates.md</c>, "Your own channel").
/// </summary>
/// <remarks>
/// <para>
/// <b>News, not contents.</b> Every subscription of a tab shares one socket, so a message is small and says that something changed; the tab fetches
/// what is large over HTTP. <b>One way:</b> a tab says what it follows, and changes things over HTTP, where antiforgery is.
/// </para>
/// <para>
/// The class is resolved in a fresh scope each time it is asked something, with the socket's <c>HttpContext</c>: what it injects sees the caller, as
/// in a request. A <see cref="Follow"/> comes on the same instance as the <see cref="MayFollowAsync"/> that allowed it, so what that one loaded can be
/// kept in a field. What <see cref="Follow"/> starts outlives the scope, so it belongs to a singleton of the application.
/// </para>
/// </remarks>
public interface ISparkLiveChannel
{
    /// <summary>The name a tab follows it by, such as <c>drawing</c>.</summary>
    static abstract string Kind { get; }

    /// <summary>
    /// Whether the caller may follow <paramref name="key"/>. Asked when the tab subscribes, and again at least every <c>Spark:Live:Revalidate</c>:
    /// the channel ends once the answer is no. A tab can't tell "unknown" from "not allowed".
    /// </summary>
    Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken);

    /// <summary>
    /// Starts following <paramref name="key"/>: writes how things stand, and then what comes, until the result is disposed. Do both under one lock
    /// of the application, so that nothing falls between. A tab that comes back, or that fell too far behind, is served by a new call: it
    /// needs no more than how things stand.
    /// </summary>
    IDisposable Follow(string key, ISparkLiveChannelWriter writer);
}

/// <summary>What a channel tells one tab.</summary>
public interface ISparkLiveChannelWriter
{
    /// <summary>
    /// Queues one message, the JSON of a value. Messages arrive in this order. It never waits, so it may be called under a lock.
    /// </summary>
    /// <exception cref="ArgumentException">The message is larger than <c>Spark:Live:MaxMessageBytes</c>, or it isn't JSON.</exception>
    void Write(ReadOnlyMemory<byte> json);

    /// <summary>There is nothing left to follow, such as a drawing that is deleted: the tab hears it after what was written before.</summary>
    void End();
}

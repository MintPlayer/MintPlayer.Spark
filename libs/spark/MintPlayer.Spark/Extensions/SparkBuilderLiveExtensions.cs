using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.Live;

namespace MintPlayer.Spark.Extensions;

/// <summary>
/// Live updates (X4, <c>docs/guide-live-updates.md</c>). Always on: <c>"live": true</c> on a type or query in
/// the model JSON is all an application writes (D34). This call is only for code options:
/// <code>
/// builder.Services.AddSpark(builder.Configuration, spark => spark.AddLive(o => o.Source = SparkLiveSource.Actions));
/// </code>
/// Configuration (<c>Spark:Live</c>) does the same without code.
/// </summary>
public static class SparkBuilderLiveExtensions
{
    /// <summary>Applies <paramref name="configure"/> over <c>Spark:Live</c> (code wins).</summary>
    public static ISparkBuilder AddLive(this ISparkBuilder builder, Action<SparkLiveOptions> configure)
    {
        ArgumentNullException.ThrowIfNull(configure);
        builder.Services.Configure(configure);
        return builder;
    }

    /// <summary>
    /// Serves <typeparamref name="TChannel"/> over <c>/spark/live</c>: news of the application's own, which a tab follows over
    /// the socket it already has (<c>docs/guide-live-updates.md</c>, "Your own channel"). The generated <c>AddLiveChannels()</c>
    /// does this for every channel of the project.
    /// </summary>
    /// <exception cref="InvalidOperationException">Another channel has the same <see cref="ISparkLiveChannel.Kind"/>.</exception>
    public static ISparkBuilder AddLiveChannel<TChannel>(this ISparkBuilder builder) where TChannel : class, ISparkLiveChannel
    {
        var known = builder.Services.Select(service => service.ImplementationInstance).OfType<LiveChannelKind>().FirstOrDefault(one => one.Kind == TChannel.Kind);
        if (known?.Type == typeof(TChannel))
            return builder;
        if (known is not null)
            throw new InvalidOperationException($"Two live channels are named '{TChannel.Kind}': {known.Type} and {typeof(TChannel)}.");
        builder.Services.TryAddScoped<TChannel>();
        builder.Services.AddSingleton(new LiveChannelKind(TChannel.Kind, typeof(TChannel)));
        return builder;
    }
}

using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Builder;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>Configures upload sessions: their handlers and their limits.</summary>
public sealed class UploadSessionsBuilder
{
    internal UploadSessionsBuilder(IServiceCollection services) => Services = services;

    public IServiceCollection Services { get; }

    /// <summary>Adds a handler, which serves the kind it names; resolved per request.</summary>
    public UploadSessionsBuilder AddHandler<THandler>() where THandler : class, ISparkUploadSessionHandler
    {
        Services.AddScoped<ISparkUploadSessionHandler, THandler>();
        return this;
    }

    /// <summary>Sets the limits in code; they win over <c>Spark:Files:Sessions</c>.</summary>
    public UploadSessionsBuilder ConfigureOptions(Action<SparkUploadSessionOptions> configure)
    {
        Services.Configure(configure);
        return this;
    }
}

/// <summary>
/// Upload sessions (D34 of docs/mercator_PRD.md, §5.15): a large upload in many parts, sent in batches and retried, with
/// an app's handler deciding what a part is and what the commit does.
/// <code>
/// builder.Services.AddSpark(builder.Configuration, spark =>
/// {
///     spark.AddUploadSessions(sessions => sessions
///         .AddHandler&lt;DrawingUploadHandler&gt;()
///         .ConfigureOptions(o => o.MaxBatchBytes = 64 * 1024 * 1024));
/// });
/// </code>
/// Independent of <c>AddFiles</c>: it brings neither the file attributes' routes nor their scanner requirement.
/// </summary>
public static class SparkUploadSessionsExtensions
{
    internal sealed class UploadSessionsMarker;

    /// <summary>
    /// Registers the session routes (<c>/spark/files/sessions</c>: open, parts, commit, abort), the session document,
    /// which expires, and the sweeper that aborts idle sessions through their handler.
    /// </summary>
    public static ISparkBuilder AddUploadSessions(this ISparkBuilder builder, Action<UploadSessionsBuilder>? configure = null)
    {
        var services = builder.Services;
        if (services.Any(d => d.ServiceType == typeof(UploadSessionsMarker)))
            throw new InvalidOperationException("AddUploadSessions() is called twice; configure upload sessions in one call.");
        services.AddSingleton<UploadSessionsMarker>();

        services.AddOptions<SparkUploadSessionOptions>();
        services.AddSingleton<IConfigureOptions<SparkUploadSessionOptions>>(sp => new ConfigureNamedOptions<SparkUploadSessionOptions>(
            Options.DefaultName,
            options => sp.GetService<IConfiguration>()?.GetSection(SparkUploadSessionOptions.SectionName).Bind(options)));
        configure?.Invoke(new UploadSessionsBuilder(services));

        services.TryAddSingleton(TimeProvider.System);
        // The session service and the sweeper (a hosted service): [Register] on each class (SparkUploadSessionsServices).
        services.AddSparkUploadSessionsServices();
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<SparkUploadSession>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoreReadinessServiceCollectionExtensions.AddSparkStoreReadiness(services);

        // A session's document expires a day after it went idle, should the sweeper never have reached it.
        builder.Registry.RequireDocumentExpiration("Spark.Files upload sessions");
        SparkFilesExtensions.MapEndpointsOnce(builder);
        return builder;
    }
}

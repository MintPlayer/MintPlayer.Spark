using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Builder;

namespace MintPlayer.Spark.Legal;

/// <summary>
/// The operator's identity for an application's legal pages (<see cref="SparkLegalPage"/>):
/// <code>
/// builder.Services.AddSpark(builder.Configuration, spark => spark.AddLegal());
/// // an endpoint: new SparkLegalPage(SparkLegalPage.LanguageFor(request, ["en", "nl"]), legal.Value).Begin(…)…
/// </code>
/// </summary>
public static class SparkBuilderLegalExtensions
{
    /// <summary>
    /// Binds <see cref="SparkLegalOptions"/> from <c>Spark:Legal</c>, then <paramref name="configure"/> (code wins over
    /// configuration, as everywhere in Spark), and logs in production which required values are still missing.
    /// </summary>
    public static ISparkBuilder AddLegal(this ISparkBuilder builder, Action<SparkLegalOptions>? configure = null)
    {
        var section = builder.Configuration?.GetSection(SparkLegalOptions.SectionName);
        builder.Services.AddOptions<SparkLegalOptions>().Configure(options =>
        {
            section?.Bind(options);
            configure?.Invoke(options);
        });
        // The configuration check, a hosted service: [Register] on the class (SparkLegalServices).
        builder.Services.AddSparkLegalServices();
        return builder;
    }
}

/// <summary>Logs, in production, which <see cref="SparkLegalOptions"/> values the legal pages still show as "to be completed". A warning, never a failure.</summary>
[Register(typeof(IHostedService), ServiceLifetime.Singleton, "SparkLegalServices", EGeneratedAccessibility.Internal, Mode = ERegistrationMode.TryAddEnumerable)]
internal sealed partial class SparkLegalConfigurationCheck : IHostedService
{
    [Inject] private readonly IOptions<SparkLegalOptions> options;
    [Inject] private readonly IHostEnvironment environment;
    [Inject] private readonly ILogger<SparkLegalConfigurationCheck> logger;

    public Task StartAsync(CancellationToken cancellationToken)
    {
        if (environment.IsProduction() && options.Value.Missing() is { Count: > 0 } missing)
            logger.LogWarning("The legal pages show \"[to be completed]\" for {Keys}: set them in the server's configuration.", string.Join(", ", missing));
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}

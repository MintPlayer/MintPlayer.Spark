using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Files.Sessions;

/// <summary>
/// Aborts idle upload sessions through their handler, every <see cref="SparkUploadSessionOptions.SweepInterval"/>.
/// Nothing runs when a document expires (<c>IExpiring</c>), and an idle session's parts are the app's, so the library
/// sweeps them itself. Each session ends in a scope of its own.
/// </summary>
[Register(typeof(IHostedService), ServiceLifetime.Singleton, "SparkUploadSessionsServices", Mode = ERegistrationMode.TryAddEnumerable)]
internal sealed partial class UploadSessionSweeper : BackgroundService
{
    [Inject] private readonly IServiceScopeFactory scopes;
    [Inject] private readonly IOptions<SparkUploadSessionOptions> options;
    [Inject] private readonly TimeProvider clock;
    [Inject] private readonly ILogger<UploadSessionSweeper> logger;

    /// <summary>#536 D41: the sessions have no table before <c>UseSpark</c> applies a relational schema.</summary>
    [Inject] private readonly ISparkStoreReadiness storeReadiness;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await storeReadiness.WaitAsync(stoppingToken);
            using var timer = new PeriodicTimer(options.Value.SweepInterval, clock);
            do
            {
                await SweepOnceAsync(stoppingToken);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    internal async Task<int> SweepOnceAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var scope = scopes.CreateScope();
            var ended = await scope.ServiceProvider.GetRequiredService<UploadSessionService>().SweepAsync(async (token, ct) =>
            {
                using var own = scopes.CreateScope();
                await own.ServiceProvider.GetRequiredService<UploadSessionService>().EndIdleAsync(token, ct);
            }, cancellationToken);
            if (ended > 0)
                logger.LogInformation("The upload session sweep ended {Count} idle or finished session(s).", ended);
            return ended;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "The upload session sweep failed; it runs again in {Interval}.", options.Value.SweepInterval);
            return 0;
        }
    }
}

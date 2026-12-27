using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using MintPlayer.Spark.Extensions;

namespace Mintbeats.Endpoints;

/// <summary>The editor's own limits, on top of Spark's per-IP limiter for the prefix: saves per user, play reads per address.</summary>
public static class MintbeatsRateLimits
{
    public const string SavePolicy = "mintbeats-save";

    public const string PlayPolicy = "mintbeats-play";

    /// <summary>Recordings, up and down: a song may have dozens.</summary>
    public const string AudioPolicy = "mintbeats-audio";

    /// <summary>Spark's limiter, over the editor's API too.</summary>
    public static void ConfigureSparkLimiter(SparkRateLimiterOptions limiter)
        // Assigning replaces Spark's defaults, so they are listed.
        => limiter.PathPrefixes = ["/spark", "/connect", "/api"];

    public static IServiceCollection AddMintbeatsRateLimits(this IServiceCollection services, IConfiguration configuration)
    {
        var savesPerMinute = configuration.GetValue("Mintbeats:RateLimits:SavesPerMinute", 240);
        var playsPerMinute = configuration.GetValue("Mintbeats:RateLimits:PlaysPerMinute", 60);
        var audioPerMinute = configuration.GetValue("Mintbeats:RateLimits:AudioPerMinute", 300);
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(SavePolicy, context => Window(
                context.User.Identity?.IsAuthenticated == true
                    ? $"user:{context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value}"
                    : $"ip:{context.Connection.RemoteIpAddress}",
                savesPerMinute));
            options.AddPolicy(PlayPolicy, context => Window($"ip:{context.Connection.RemoteIpAddress}", playsPerMinute));
            options.AddPolicy(AudioPolicy, context => Window($"ip:{context.Connection.RemoteIpAddress}", audioPerMinute));
        });
        return services;
    }

    private static RateLimitPartition<string> Window(string key, int permits)
        => RateLimitPartition.GetFixedWindowLimiter(key,
            _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 });
}

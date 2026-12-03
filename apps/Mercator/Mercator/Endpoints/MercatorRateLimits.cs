using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using MintPlayer.Spark.Extensions;

namespace Mercator.Endpoints;

/// <summary>The editor's own rate limit (D29), on top of Spark's per-IP limiter for the prefix: saves per user.</summary>
public static class MercatorRateLimits
{
    public const string SavePolicy = "mercator-save";

    /// <summary>
    /// The viewer's reads, a budget of their own in Spark's limiter (§5.19): a drawing's index, cells and rasters, one
    /// request each. A cold open of the largest DWG asks for about 90 at once and a zoom for dozens, which Spark's shared
    /// 150 per 10 s refused with 429s.
    /// </summary>
    public const string ContentBudget = "mercator-content";

    /// <summary>Spark's limiter for the API, with the viewer's budget unless configuration names one.</summary>
    public static void ConfigureSparkLimiter(SparkRateLimiterOptions limiter)
    {
        // Assigning replaces Spark's defaults, so they are listed.
        limiter.PathPrefixes = ["/spark", "/connect", "/api/mercator"];
        limiter.Budgets.TryAdd(ContentBudget, new SparkRateLimitBudget
        {
            PermitLimit = 1000,
            Window = TimeSpan.FromSeconds(10),
        });
    }

    public static IServiceCollection AddMercatorRateLimits(this IServiceCollection services, IConfiguration configuration)
    {
        var savesPerMinute = configuration.GetValue("Mercator:Quotas:SavesPerMinute", 120);
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(SavePolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                partitionKey: context.User.Identity?.IsAuthenticated == true
                    ? $"user:{context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value}"
                    : $"ip:{context.Connection.RemoteIpAddress}",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = savesPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
        });
        return services;
    }
}

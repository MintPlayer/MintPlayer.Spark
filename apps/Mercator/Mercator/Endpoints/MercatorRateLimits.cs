using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

namespace Mercator.Endpoints;

/// <summary>The editor's own rate limit (D29), on top of Spark's per-IP limiter for the prefix: saves per user.</summary>
public static class MercatorRateLimits
{
    public const string SavePolicy = "mercator-save";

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

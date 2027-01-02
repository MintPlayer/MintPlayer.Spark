using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Authorization.Configuration;

namespace MintPlayer.Spark.Authorization.Identity;

/// <inheritdoc cref="ISparkReauthentication"/>
internal sealed partial class SparkReauthentication<TUser> : ISparkReauthentication
    where TUser : SparkUser
{
    [Inject] private readonly SignInManager<TUser> signInManager;
    [Inject] private readonly IOptions<SparkAuthenticationOptions> options;
    [Inject] private readonly TimeProvider time;

    public Task<bool> IsRecentAsync() => IsWithinAsync(options.Value.AccountChangeMaxAge);

    public Task<bool> IsWithinAsync(TimeSpan maxAge) => IsRecentAsync(signInManager, time, maxAge);

    /// <summary>A session that doesn't say when its user last proved who they are is not recent.</summary>
    internal static async Task<bool> IsRecentAsync(SignInManager<TUser> signInManager, TimeProvider? time, TimeSpan maxAge)
        => signInManager is SparkSignInManager<TUser> spark
            && await spark.GetLastProofAtAsync() is { } at
            && (time ?? TimeProvider.System).GetUtcNow() - at <= maxAge;
}

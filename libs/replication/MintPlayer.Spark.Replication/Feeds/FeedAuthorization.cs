using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Replication.Authentication;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Feeds;

/// <summary>
/// Whether this owner may feed <c>module</c> a collection: its <c>security.json</c> must grant the module's group
/// (<c>Module:{Name}</c>) <c>Replicate/{Collection}</c>, as <c>/spark/etl/deploy</c> required (F12). A consumer declares
/// what it copies in the registry; only the owner decides what it shares. Without this, any module able to register
/// could read any collection, the users included.
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class FeedAuthorization
{
    [Inject] private readonly IServiceScopeFactory scopeFactory;

    public Task<bool> MayReplicateAsync(string module, string collection, CancellationToken cancellationToken)
    {
        // ⚠️ Without the caller's execution context: setting IHttpContextAccessor.HttpContext clears the holder it finds
        // in the current async context, which would leak the module's identity into the feed manager's later work
        // (the same reason SparkPrerenderDispatcher runs its requests this way).
        Task<bool> task;
        using (ExecutionContext.SuppressFlow())
            task = Task.Run(() => CheckAsync(module, collection, cancellationToken), cancellationToken);
        return task;
    }

    private async Task<bool> CheckAsync(string module, string collection, CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        if (scope.ServiceProvider.GetService<IHttpContextAccessor>() is not { } accessor)
            return false;

        var request = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        request.EstablishModuleIdentity(module);
        accessor.HttpContext = request;
        try
        {
            return await scope.ServiceProvider.GetRequiredService<IPermissionService>().IsAllowedAsync("Replicate", collection, cancellationToken);
        }
        finally
        {
            accessor.HttpContext = null;
        }
    }
}

using System.Net.Http.Json;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Replication.Registry;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Services;

/// <summary>A call to another module, at the URL the registry holds for it, with this module's certificate.</summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class ModuleClient
{
    [Inject] private readonly IReplicationRegistry registry;
    [Inject] private readonly IReplicationHttpClientProvider httpClients;

    /// <exception cref="ModuleNotRegisteredException">The registry has no module of that name.</exception>
    /// <exception cref="HttpRequestException">The module was unreachable or answered with an error status.</exception>
    public async Task<TResponse> PostAsync<TRequest, TResponse>(string module, string path, TRequest body, CancellationToken cancellationToken)
    {
        var target = await registry.FindAsync(module, cancellationToken) ?? throw new ModuleNotRegisteredException(module);
        var client = httpClients.GetClient(module);
        using var response = await client.PostAsJsonAsync(target.Url.TrimEnd('/') + path, body, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new HttpRequestException($"Module '{module}' answered {(int)response.StatusCode} to {path}.", null, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<TResponse>(cancellationToken)
            ?? throw new HttpRequestException($"Module '{module}' answered {path} with no body.");
    }
}

/// <summary>The registry has no module of this name: it has not started yet, or it was unregistered.</summary>
internal sealed class ModuleNotRegisteredException(string module)
    : Exception($"No module '{module}' is registered in the replication registry.")
{
    public string Module { get; } = module;
}

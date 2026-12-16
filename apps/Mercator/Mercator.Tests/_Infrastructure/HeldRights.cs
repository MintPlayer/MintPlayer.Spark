using MintPlayer.Spark.Abstractions.Authorization;

namespace Mercator.Tests;

/// <summary>
/// The rights a test's caller holds, as <c>Action/Target</c> (security.json): what a test container registers as
/// <see cref="IPermissionService"/> beside its fake user. A plain drawing needs none, and a PCB design, symbol or footprint
/// needs its own (docs/mercator_pcb_PRD.md D25).
/// </summary>
internal sealed class HeldRights(params string[] rights) : IPermissionService
{
    private readonly HashSet<string> held = new(rights, StringComparer.Ordinal);

    public Task<bool> IsAllowedAsync(string action, string target, CancellationToken cancellationToken = default)
        => Task.FromResult(held.Contains($"{action}/{target}"));

    public async Task EnsureAuthorizedAsync(string action, string target, CancellationToken cancellationToken = default)
    {
        if (!await IsAllowedAsync(action, target, cancellationToken))
            throw new SparkAccessDeniedException($"{action}/{target}");
    }
}

using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Interceptors;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Moderation.Services;

/// <summary>
/// Moderation's veto over satellite writes (contributions M5, PRD S-C5): a suspended account writes
/// nothing, and a locked <see cref="IModeratable"/> document (a locked contribution) is not rewritten or
/// withdrawn by those the lock binds. Refuses exactly as a PO save is refused. The interceptor's own
/// checks, so the two answers never drift.
/// </summary>
[Register(typeof(ISatelliteWriteGuard), ServiceLifetime.Scoped, Mode = ERegistrationMode.TryAddEnumerable)]
internal sealed partial class ModerationSatelliteWriteGuard : ISatelliteWriteGuard
{
    [Inject] private readonly ModerationInterceptor interceptor;

    public async ValueTask EnsureMayWriteAsync(SatelliteWriteContext context)
        => await interceptor.EnsureMayWriteSatelliteAsync(context);
}

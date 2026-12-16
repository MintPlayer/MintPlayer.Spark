using Mercator.Entities;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>A user's PCB components (docs/mercator_pcb_PRD.md D6): the quota (D24), and what an account's deletion removes.</summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class PcbComponentService
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;

    /// <summary>Why <paramref name="userId"/> may not make another component, or null while one more fits (D24).</summary>
    public async Task<MercatorRefusal?> NewComponentRefusalAsync(string userId, CancellationToken ct)
    {
        // Not stale: a component made a moment ago must count, as for the drawing quota.
        var count = await session.CountAsync(session.Query<PcbComponent>(DrawingService.IndexWait).Where(c => c.CreatedBy == userId), ct);
        var max = quotas.Value.MaxPcbComponents;
        return count >= max
            ? new MercatorRefusal(409, "quota.pcbComponents", $"You have {count} components, the most allowed is {max}. Delete one first.", count, max)
            : null;
    }

    /// <summary>
    /// A page of <paramref name="ownerId"/>'s components, by id. A user may have thousands (D24), so a caller that takes them
    /// all goes page by page.
    /// </summary>
    internal static Task<List<PcbComponent>> PageOfAsync(ISparkSession session, string ownerId, int skip, int take, CancellationToken ct)
        => session.ToListAsync(session.Query<PcbComponent>(DrawingService.IndexWait)
            .Where(c => c.CreatedBy == ownerId)
            .OrderBy(c => c.Id)
            .Skip(skip)
            .Take(take), ct);
}

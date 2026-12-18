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
    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly MintPlayer.Spark.Abstractions.Authorization.IPermissionService permissions;

    /// <summary>
    /// How many schematic symbols, footprints and components the caller has, and may have (D24, §5.4 L8). The parts page asks
    /// before a copy or an import, so one that does not fit is refused before it starts, never halfway. A caller without a PCB
    /// right (D25) is answered as if there were no such address.
    /// </summary>
    public async Task<IResult> UsageAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (!await PcbKinds.MayAnyAsync(permissions, ct)) return TypedResults.NotFound();
        var q = quotas.Value;
        // Not stale, as for each quota: what the page made a moment ago counts.
        Task<int> Parts(LookupReferences.EMercatorDrawingKind kind) => session.CountAsync(session.Query<Drawing>(DrawingService.IndexWait)
            .Where(MercatorAccess.StoredFor(userId))
            .Where(PcbKinds.CountedWith(kind)), ct);
        var symbols = await Parts(LookupReferences.EMercatorDrawingKind.PcbSymbol);
        var footprints = await Parts(LookupReferences.EMercatorDrawingKind.PcbFootprint);
        var components = await session.CountAsync(session.Query<PcbComponent>(DrawingService.IndexWait).Where(c => c.CreatedBy == userId), ct);
        return TypedResults.Ok(new
        {
            symbols = new { count = symbols, max = q.MaxPcbSymbols },
            footprints = new { count = footprints, max = q.MaxPcbFootprints },
            components = new { count = components, max = q.MaxPcbComponents },
        });
    }

    /// <summary>
    /// The version each of the caller's copied components stands at, by the component's id (#903, D28); one without a stamp is
    /// left out. The parts page can't read it from its query: a query sends only the columns it draws, and a hash is no column.
    /// A caller without a PCB right (D25) is answered as if there were no such address.
    /// </summary>
    public async Task<IResult> VersionsAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        if (!await PcbKinds.MayAnyAsync(permissions, ct)) return TypedResults.NotFound();
        // Not stale: the page asks again right after a copy. One page, as the quota bounds it.
        var components = await PageOfAsync(session, userId, 0, quotas.Value.MaxPcbComponents, ct);
        return TypedResults.Ok(new
        {
            versions = components.Where(c => c.UpstreamVersion is not null).Select(c => new { id = c.Id, version = c.UpstreamVersion }),
        });
    }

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

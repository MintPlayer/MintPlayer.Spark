using System.Linq.Expressions;
using Mercator.Entities;
using Mercator.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using MintPlayer.Spark.Services;

namespace Mercator.Actions;

/// <summary>
/// A user's PCB components (docs/mercator_pcb_PRD.md D6). Like a drawing, one is its creator's, and an administrator reads
/// every one. Who may see them at all is security.json's: until P4 only administrators (D25).
/// </summary>
public partial class PcbComponentActions : DefaultPersistentObjectActions<PcbComponent>, IBeforeSave<PcbComponent>
{
    /// <summary>The source of a component the user made: in the form, or with "New component" (D8).</summary>
    public const string OwnSource = "own";

    [Inject] private readonly MercatorAccess access;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly PcbComponentService components;
    [Inject] private readonly ITranslationsLoader? translations;
    [Inject] private readonly PcbPackIndex packs;

    public override async Task<Expression<Func<PcbComponent, bool>>?> GetRowFilterAsync(string action)
    {
        var reads = action is "Read" or "Query";
        if (reads && await access.IsAdministratorAsync()) return null;
        var userId = access.UserId;
        if (userId is null) return c => false;
        return c => c.CreatedBy == userId;
    }

    /// <summary>
    /// The caller's own components. An administrator's row filter lets every user's through, and those belong in no one's
    /// list. Source: "Custom.My_PcbComponents".
    /// </summary>
    public Task<IQueryable<PcbComponent>> My_PcbComponents(CustomQueryArgs args)
    {
        var userId = access.UserId;
        IQueryable<PcbComponent> query = userId is null
            ? Enumerable.Empty<PcbComponent>().AsQueryable()
            : session.Query<PcbComponent>().Where(c => c.CreatedBy == userId);
        return Task.FromResult(query);
    }

    /// <summary>
    /// Where a new component comes from (D8, §5.4 L7, L8). Source and Licence are read-only, so nothing posted reaches them, and
    /// an edit keeps what the stored one has.
    /// <list type="bullet">
    /// <item>Made in the form or with "New component", it names no built-in part, and is the user's own.</item>
    /// <item>A copy names the built-in part in <see cref="PcbComponent.Upstream"/>, and takes the source and licence of that part's
    /// library from the server's own index. A part the index lacks is refused, so the browser's word sets no licence.</item>
    /// <item>The part a component was copied from never changes.</item>
    /// </list>
    /// </summary>
    public ValueTask OnBeforeSaveAsync(PcbComponent entity, SaveContext context)
    {
        // The origin's version (#903, D28): a pack build's hash, and only on a copy; empty is "version unknown".
        if (string.IsNullOrEmpty(entity.UpstreamVersion))
            entity.UpstreamVersion = null;
        else if (string.IsNullOrEmpty(entity.Upstream) || !PcbKinds.TryVersion(entity.UpstreamVersion))
            throw new MercatorRefusal(400, "pcbComponent.upstreamVersion", "An origin's version is a hash, and only a copy has one.")
                .ToException(translations, nameof(PcbComponent.UpstreamVersion));

        if (context.Operation == PersistentObjectOperation.New)
        {
            if (string.IsNullOrEmpty(entity.Upstream))
            {
                entity.Upstream = null;
                entity.Source = OwnSource;
                entity.Licence = null;
            }
            else if (PcbKinds.TryUpstream(entity.Upstream, out var part) && packs.ComponentFile(part.Source, part.Library, part.Name) is { } file)
            {
                entity.Source = file.Source;
                entity.Licence = file.Licence;
            }
            else
            {
                throw new MercatorRefusal(400, "pcbComponent.upstream", "There is no such built-in component.")
                    .ToException(translations, nameof(PcbComponent.Upstream));
            }
        }
        else if (context.Before is PcbComponent before && (entity.Upstream ?? "") != (before.Upstream ?? ""))
        {
            throw new MercatorRefusal(400, "pcbComponent.upstreamChanged", "A component keeps the part it was copied from.")
                .ToException(translations, nameof(PcbComponent.Upstream));
        }
        return ValueTask.CompletedTask;
    }

    /// <summary>
    /// Past the quota (D24) the list no longer offers New and says why, as the drawing list does past its own (#735); New
    /// is asked again at submit.
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        var asks = context.Phase == DisableActionsPhase.Load
            ? context.TargetKind == DisableActionsTargetKind.Query || context.IsNewObject
            : context.ActionName == "New";
        if (!asks || access.UserId is not { } userId) return;
        if (await components.NewComponentRefusalAsync(userId, CancellationToken.None) is not { } refusal) return;

        target.DisableActions("New");
        if (context.Phase == DisableActionsPhase.Load)
            target.AddNotification(refusal.Say(translations), NotificationKind.Warning);
    }
}

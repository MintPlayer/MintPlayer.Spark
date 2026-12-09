using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// Deleting an account deletes its drawings (docs/mercator_PRD.md D26, §5.27). Spark runs this before it deletes the
/// account; a throw stops the deletion with the account intact, and a retry runs it again.
/// <para>
/// Each drawing's content goes first, then the drawing documents: a retry after a failure still finds the drawings whose
/// content is left, so nothing is orphaned. Drawings keep no revisions, so nothing of them stays behind.
/// </para>
/// </summary>
[Register(typeof(ISparkAccountDeletionHandler), ServiceLifetime.Scoped)]
public sealed partial class MercatorAccountDeletionHandler : ISparkAccountDeletionHandler
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly DrawingService drawings;

    public async Task OnDeletingAccountAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        // The account's "didn't open right" reports and their files go too (§5.28).
        await ImportReportService.DeleteAllOfAsync(store, account.Id, cancellationToken);

        // The user's settings (D11) go too; a retry finds them gone and deletes nothing.
        using (var settings = store.OpenSession())
        {
            settings.Delete(typeof(MercatorUserSettings), MercatorUserSettings.IdOf(account.Id));
            await settings.SaveChangesAsync(cancellationToken);
        }

        var ids = await MercatorAccountData.DrawingIdsAsync(store, account.Id, cancellationToken);
        foreach (var id in ids)
            await drawings.DeleteContentAsync(id, cancellationToken);
        if (ids.Count == 0) return;

        using var session = store.OpenSession();
        foreach (var id in ids)
            session.Delete(typeof(Drawing), id);
        await session.SaveChangesAsync(cancellationToken);
    }
}

/// <summary>
/// The account's drawings in "Download my data" (§5.27): what each is, not its content. The content can be any size
/// (D33), and the user uploaded it; its export as DWG or DXF comes with Stage 2's export.
/// </summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "drawings";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
        => (await MercatorAccountData.DrawingsAsync(store, account.Id, cancellationToken))
            .Select(d => new
            {
                name = d.Name,
                kind = d.Kind.ToString(),
                crs = d.Crs,
                verticalDatum = d.VerticalDatum,
                linework = d.Linework.ToString(),
                entityCount = d.EntityCount,
                contentBytes = d.ContentBytes,
                createdAt = d.CreatedAt,
                modifiedAt = d.ModifiedAt,
                link = DrawingService.ViewerPath(d.Id!["Drawings/".Length..]),
            })
            .ToList();
}

/// <summary>
/// The account's settings in "Download my data" (docs/mercator_shortcuts_PRD.md D24): the LINK default, the keyboard
/// preset and the changes over it, or the defaults when the user never saved any.
/// </summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorSettingsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "settings";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        var settings = await session.LoadAsync<MercatorUserSettings>(MercatorUserSettings.IdOf(account.Id), cancellationToken);
        return MercatorUserSettingsService.Shape(settings);
    }
}

/// <summary>The account's "didn't open right" reports in "Download my data" (§5.28): what each is, not the file.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorReportsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "reports";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
        => (await ImportReportService.OfAsync(store, account.Id, cancellationToken))
            .Select(r => new
            {
                fileName = r.FileName,
                fileBytes = r.FileBytes,
                note = r.Note,
                error = r.Error,
                complete = r.Complete,
                reportedAt = r.ReportedAtUtc,
                expiresAt = r.ExpiresAtUtc,
            })
            .ToList();
}

internal static class MercatorAccountData
{
    private const int Page = 1024;

    /// <summary>Every drawing of <paramref name="ownerId"/>, oldest first, a page of <see cref="Page"/> per request.</summary>
    public static async Task<IReadOnlyList<Drawing>> DrawingsAsync(ISparkStore store, string ownerId, CancellationToken ct)
    {
        using var session = store.OpenSession();
        var all = new List<Drawing>();
        while (true)
        {
            var page = await session.ToListAsync(session.Query<Drawing>(DrawingService.IndexWait)
                .Where(d => d.CreatedBy == ownerId)
                .OrderBy(d => d.CreatedAt)
                .Skip(all.Count)
                .Take(Page), ct);
            all.AddRange(page);
            if (page.Count < Page) return all;
        }
    }

    /// <summary>Every drawing id of <paramref name="ownerId"/>.</summary>
    public static async Task<IReadOnlyList<string>> DrawingIdsAsync(ISparkStore store, string ownerId, CancellationToken ct)
        => (await DrawingsAsync(store, ownerId, ct)).Select(d => d.Id!).ToList();
}

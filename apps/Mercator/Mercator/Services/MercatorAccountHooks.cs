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
    [Inject] private readonly MintPlayer.Spark.Files.Storage.IFileStore files;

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

        // The markers of the legal versions they were told about (D31); a retry finds none.
        using (var notices = store.OpenSession())
        {
            foreach (var notice in await notices.LoadStartingWithAsync<MercatorLegalNotice>(MercatorLegalNotice.PrefixOf(account.Id), pageSize: 100, cancellationToken: cancellationToken))
                notices.Delete(notice);
            await notices.SaveChangesAsync(cancellationToken);
        }

        // The account's own fonts and pen tables (annotation PRD D2, D15), with their bytes; a retry finds none. The loop takes a
        // page at a time, so an account with many still ends.
        while (true)
        {
            using var assets = store.OpenSession();
            var page = await assets.LoadStartingWithAsync<MercatorUserAsset>(MercatorUserAsset.PrefixOf(account.Id), pageSize: 256, cancellationToken: cancellationToken);
            if (page.Count == 0) break;
            foreach (var asset in page) assets.Delete(asset);
            await assets.SaveChangesAsync(cancellationToken);
        }

        // And the user's folders (docs/mercator_drawing_folders_PRD.md D1), which hold no content of their own.
        using (var folders = store.OpenSession())
        {
            foreach (var folder in (await MercatorAccountData.FoldersAsync(folders, account.Id, cancellationToken)).Values)
                folders.Delete(folder);
            await folders.SaveChangesAsync(cancellationToken);
        }

        // And the user's code libraries (docs/mercator_surveying_PRD.md D13).
        using (var libraries = store.OpenSession())
        {
            foreach (var library in await CodeLibraryService.OfAsync(libraries, account.Id, cancellationToken))
                libraries.Delete(library);
            await libraries.SaveChangesAsync(cancellationToken);
        }

        // And what is known of the user's point clouds (docs/mercator_point_clouds_PRD.md D1). Their points are in the browser, which empties itself.
        using (var clouds = store.OpenSession())
        {
            var gone = await PointCloudService.OfAsync(clouds, account.Id, cancellationToken);
            foreach (var cloud in gone)
                clouds.Delete(cloud);
            await clouds.SaveChangesAsync(cancellationToken);
            // Their slabs (field notes PRD D55): RavenDB's attachments went with the documents, another store's objects go here.
            foreach (var cloud in gone) await PointCloudService.DeleteStoredAsync(files, cloud.Id!, cancellationToken);
        }

        // And the user's own makers of circuit boards and their reports about them (docs/mercator_pcb_quality_PRD.md Q-D21h). A maker
        // that was shared is everyone's, and stays.
        using (var makers = store.OpenSession())
        {
            foreach (var maker in await PcbMakerService.OfAsync(makers, account.Id, cancellationToken))
                makers.Delete(maker);
            foreach (var report in await PcbMakerService.ReportsOfAsync(makers, account.Id, cancellationToken))
                makers.Delete(report);
            await makers.SaveChangesAsync(cancellationToken);
        }

        // And the user's PCB components (docs/mercator_pcb_PRD.md D6), a page at a time: a user may have thousands (D24).
        // Each page is deleted before the next is read, so the next page starts at the front again.
        while (true)
        {
            using var parts = store.OpenSession();
            var page = await PcbComponentService.PageOfAsync(parts, account.Id, 0, 256, cancellationToken);
            if (page.Count == 0) break;
            foreach (var component in page) parts.Delete(component);
            await parts.SaveChangesAsync(cancellationToken);
        }

        // And the user's projects (docs/mercator_pcb_PRD.md D21), which hold references only.
        while (true)
        {
            using var projects = store.OpenSession();
            var page = await ProjectService.OfAsync(projects, account.Id, cancellationToken);
            if (page.Count == 0) break;
            foreach (var project in page)
            {
                projects.Delete(typeof(ProjectImageSetup), ProjectImageSetup.IdOf(ProjectService.KeyOfId(project.Id!)));
                projects.Delete(project);
            }
            await projects.SaveChangesAsync(cancellationToken);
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
    {
        IReadOnlyDictionary<string, Folder> folders;
        using (var session = store.OpenSession())
            folders = await MercatorAccountData.FoldersAsync(session, account.Id, cancellationToken);
        return (await MercatorAccountData.DrawingsAsync(store, account.Id, cancellationToken))
            .Select(d => new
            {
                name = d.Name,
                // Where it is filed, as folder names from the top (docs/mercator_drawing_folders_PRD.md D1); empty at the top.
                folder = MercatorAccountData.PathOf(d.FolderId, folders),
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
}

/// <summary>
/// The account's drawings' files in "Download my data" (annotation PRD D17): what each is and where, not its bytes, as the
/// drawings are listed without their content. The user downloads a file from its drawing.
/// </summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorFilesPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "drawingFiles";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        var result = new List<object>();
        foreach (var drawing in await MercatorAccountData.DrawingsAsync(store, account.Id, cancellationToken))
        {
            var key = drawing.Id!["Drawings/".Length..];
            using var session = store.OpenSession();
            foreach (var file in await session.LoadStartingWithAsync<DrawingFile>(DrawingFile.PrefixOf(key), pageSize: 1024, cancellationToken: cancellationToken))
            {
                if (!file.Complete) continue;
                result.Add(new
                {
                    drawing = drawing.Name,
                    name = file.Name,
                    kind = file.Kind,
                    contentType = file.ContentType,
                    bytes = file.Bytes,
                    sha256 = file.Sha256,
                    addedAt = file.CreatedAt,
                    link = DrawingService.ViewerPath(key),
                });
            }
        }
        return result;
    }
}

/// <summary>
/// The image zones, cameras and named exports of the account's drawings and projects in "Download my data" (image export PRD D4, 3D views PRD
/// D9): the whole setup of each that has one, under its name.
/// </summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorImageSetupPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "imageSetups";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        var result = new List<object>();
        foreach (var drawing in await MercatorAccountData.DrawingsAsync(store, account.Id, cancellationToken))
        {
            var key = drawing.Id!["Drawings/".Length..];
            using var session = store.OpenSession();
            var setup = await session.LoadAsync<DrawingImageSetup>(DrawingImageSetup.IdOf(key), cancellationToken);
            if (Empty(setup)) continue;
            result.Add(new
            {
                drawing = drawing.Name,
                setup = DrawingImageSetupService.Shape(setup),
                modifiedAt = setup!.ModifiedAt,
                link = DrawingService.ViewerPath(key),
            });
        }

        using var projects = store.OpenSession();
        var owned = (await ProjectService.OfAsync(projects, account.Id, cancellationToken))
            .ToDictionary(p => ProjectImageSetup.IdOf(ProjectService.KeyOfId(p.Id!)), StringComparer.OrdinalIgnoreCase);
        if (owned.Count == 0) return result;
        foreach (var (id, setup) in await projects.LoadAsync<ProjectImageSetup>(owned.Keys.ToList(), cancellationToken))
        {
            if (Empty(setup)) continue;
            result.Add(new { project = owned[id].Name, setup = DrawingImageSetupService.Shape(setup), modifiedAt = setup!.ModifiedAt });
        }
        return result;
    }

    private static bool Empty(ImageSetup? setup) => setup is null || (setup.Zones.Count == 0 && setup.Cameras.Count == 0 && setup.Exports.Count == 0 && setup.Sections.Count == 0 && setup.Views.Count == 0);
}

/// <summary>The account's own fonts and pen tables in "Download my data" (annotation PRD D2, D15): each one's name, kind and size.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorAssetsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "fonts";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        return (await session.LoadStartingWithAsync<MercatorUserAsset>(MercatorUserAsset.PrefixOf(account.Id), pageSize: 1024, cancellationToken: cancellationToken))
            .OrderBy(a => a.CreatedAt)
            .Select(a => new { name = a.Name, kind = a.Kind, bytes = a.Bytes, sha256 = a.Sha256, addedAt = a.CreatedAt })
            .ToList();
    }
}

/// <summary>
/// The account's folders in "Download my data" (docs/mercator_drawing_folders_PRD.md D1): each as its path of names from
/// the top, which a folder's id would not tell a person.
/// </summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorFoldersPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "folders";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        var folders = await MercatorAccountData.FoldersAsync(session, account.Id, cancellationToken);
        return folders.Values
            .Select(f => new { path = MercatorAccountData.PathOf(f.Id, folders), createdAt = f.CreatedAt, modifiedAt = f.ModifiedAt })
            .OrderBy(f => string.Join('\u0000', f.path), StringComparer.Ordinal)
            .ToList();
    }
}

/// <summary>The account's projects in "Download my data" (docs/mercator_pcb_PRD.md D21): their names and the documents they list.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorProjectsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "projects";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        return (await ProjectService.OfAsync(session, account.Id, cancellationToken))
            .OrderBy(p => p.Name, StringComparer.Ordinal)
            .Select(p => new
            {
                name = p.Name,
                description = p.Description,
                members = p.Members.Select(m => m.Drawing ?? m.Component ?? m.CodeLibrary ?? m.PointCloud),
                createdAt = p.CreatedAt,
                modifiedAt = p.ModifiedAt,
            })
            .ToList();
    }
}

/// <summary>The account's PCB components in "Download my data" (docs/mercator_pcb_PRD.md D6), with every row.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorPcbComponentsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "pcbComponents";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        var all = new List<PcbComponent>();
        while (true)
        {
            // A session per page: a session allows a bounded number of requests, and a user may have thousands (D24).
            using var session = store.OpenSession();
            var page = await PcbComponentService.PageOfAsync(session, account.Id, all.Count, 256, cancellationToken);
            all.AddRange(page);
            if (page.Count < 256) break;
        }
        return all
            .OrderBy(c => c.Name, StringComparer.Ordinal)
            .Select(c => new
            {
                name = c.Name,
                prefix = c.Prefix,
                description = c.Description,
                library = c.Library,
                gates = c.Gates.Select(g => new { name = g.Name, symbol = g.Symbol }),
                footprints = c.Footprints.Select(f => new { name = f.Name, footprint = f.Footprint }),
                pinPads = c.PinPads.Select(p => new { package = p.Package, gate = p.Gate, pin = p.Pin, pad = p.Pad }),
                parameters = c.Parameters.Select(p => new { name = p.Name, value = p.Value }),
                simulation = c.Simulation,
                createdAt = c.CreatedAt,
                modifiedAt = c.ModifiedAt,
            })
            .ToList();
    }
}

/// <summary>The account's point clouds in "Download my data" (docs/mercator_point_clouds_PRD.md D1): all that is here of them.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorPointCloudsPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "pointClouds";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        return (await PointCloudService.OfAsync(session, account.Id, cancellationToken))
            .OrderBy(c => c.Name, StringComparer.Ordinal)
            .Select(c => new
            {
                name = c.Name,
                notes = c.Notes,
                cloud = PointCloudService.StateOf(c),
                createdAt = c.CreatedAt,
                modifiedAt = c.ModifiedAt,
            })
            .ToList();
    }
}

/// <summary>The account's code libraries in "Download my data" (docs/mercator_surveying_PRD.md D13), with every row.</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorCodeLibrariesPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "codeLibraries";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        return (await CodeLibraryService.OfAsync(session, account.Id, cancellationToken))
            .OrderBy(l => l.Name, StringComparer.Ordinal)
            .Select(l =>
            {
                var rows = CodeLibraryService.Answer(l);
                return new
                {
                    name = l.Name,
                    writing = l.Writing.ToString(),
                    notes = l.Notes,
                    features = rows.Features,
                    words = rows.Words,
                    sourceName = l.SourceName,
                    createdAt = l.CreatedAt,
                    modifiedAt = l.ModifiedAt,
                };
            })
            .ToList();
    }
}

/// <summary>The account's own makers of circuit boards, and its reports about them, in "Download my data" (docs/mercator_pcb_quality_PRD.md Q-D21h).</summary>
[Register(typeof(ISparkPersonalDataContributor), ServiceLifetime.Scoped)]
public sealed partial class MercatorPcbMakersPersonalData : ISparkPersonalDataContributor
{
    [Inject] private readonly ISparkStore store;

    public string Name => "pcbMakers";

    public async Task<object?> GetPersonalDataAsync(ISparkAccount account, CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        var makers = await PcbMakerService.OfAsync(session, account.Id, cancellationToken);
        var reports = await PcbMakerService.ReportsOfAsync(session, account.Id, cancellationToken);
        return new
        {
            makers = makers
                .OrderBy(m => m.Name, StringComparer.Ordinal)
                .Select(m => new
                {
                    name = m.Name,
                    website = m.Website,
                    checkedOn = m.CheckedOn,
                    minClearance = m.MinClearance,
                    minTrackWidth = m.MinTrackWidth,
                    minDrill = m.MinDrill,
                    minAnnularRing = m.MinAnnularRing,
                    minViaDrill = m.MinViaDrill,
                    minViaAnnularRing = m.MinViaAnnularRing,
                    minHoleToHole = m.MinHoleToHole,
                    copperToEdge = m.CopperToEdge,
                    copperToHole = m.CopperToHole,
                    silkToPad = m.SilkToPad,
                    minSilkWidth = m.MinSilkWidth,
                    platesHoles = m.PlatesHoles,
                    viasUnderParts = m.ViasUnderParts,
                    viaDrills = m.ViaDrills,
                    maxBoardThickness = m.MaxBoardThickness,
                    maxCopperLayers = m.MaxCopperLayers,
                    startClearance = m.StartClearance,
                    startTrackWidth = m.StartTrackWidth,
                    startViaDiameter = m.StartViaDiameter,
                    startViaDrill = m.StartViaDrill,
                    fileNames = m.FileNames.ToString(),
                    bottomParts = m.BottomParts.ToString(),
                    notes = m.Notes,
                    createdAt = m.CreatedAt,
                    modifiedAt = m.ModifiedAt,
                })
                .ToList(),
            reports = reports
                .OrderBy(r => r.CreatedAt)
                .Select(r => new { makerName = r.MakerName, website = r.Website, remark = r.Remark, createdAt = r.CreatedAt })
                .ToList(),
        };
    }
}

/// <summary>
/// The account's settings in "Download my data" (docs/mercator_shortcuts_PRD.md D24): the LINK default, the keyboard
/// preset and the tool set (docs/mercator_tool_customization_PRD.md D13) with the changes over them, or the defaults when
/// the user never saved any.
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
                .Where(MercatorAccess.StoredFor(ownerId))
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

    /// <summary>Every folder of <paramref name="ownerId"/>, by id: at most the folder quota, so one request.</summary>
    public static async Task<IReadOnlyDictionary<string, Folder>> FoldersAsync(ISparkSession session, string ownerId, CancellationToken ct)
        => (await session.ToListAsync(session.Query<Folder>(DrawingService.IndexWait).Where(f => f.CreatedBy == ownerId), ct))
            .ToDictionary(f => f.Id!, StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// The names from the top down to <paramref name="folderId"/>; empty for the top level or a folder that is gone. The
    /// walk stops after as many steps as there are folders, so parents that loop never hang it.
    /// </summary>
    public static string[] PathOf(string? folderId, IReadOnlyDictionary<string, Folder> folders)
    {
        var path = new List<string>();
        while (folderId is not null && path.Count < folders.Count && folders.TryGetValue(folderId, out var folder))
        {
            path.Add(folder.Name);
            folderId = folder.ParentId;
        }
        path.Reverse();
        return [.. path];
    }
}

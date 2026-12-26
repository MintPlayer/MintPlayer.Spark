using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Mercator.Entities;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Notifications;

namespace Mercator.Services;

/// <summary>Who runs Mercator: the accounts in <c>security.json</c>'s <see cref="MercatorAccess.AdministratorGroup"/>.</summary>
public interface IMercatorAdministrators
{
    Task<IReadOnlyList<string>> IdsAsync();
}

/// <inheritdoc />
/// <remarks>The store reads every account for this, so it is asked for what happens a few times a year, not per request.</remarks>
[Register(typeof(IMercatorAdministrators), ServiceLifetime.Scoped)]
public sealed partial class MercatorAdministrators : IMercatorAdministrators
{
    [Inject] private readonly UserManager<SparkUser> users;

    public async Task<IReadOnlyList<string>> IdsAsync()
        => (await users.GetUsersInRoleAsync(MercatorAccess.AdministratorGroup)).Select(u => u.Id).OfType<string>().ToList();
}

/// <summary>
/// What the user says of the boards they make themselves (docs/mercator_pcb_capabilities_PRD.md C-D7). <paramref name="Vias"/> is how two sides are
/// joined: <c>rivets</c>, <c>wires</c>, or <c>none</c>, which leaves one layer of copper.
/// </summary>
public sealed record PcbMyselfRequest(string? Vias, bool PlatesHoles, bool ViasUnderParts);

/// <summary>
/// The makers of circuit boards and the reports about them (docs/mercator_pcb_quality_PRD.md Q-D21g, Q-D21h): what a maker may
/// hold, a copy of one, and making one everyone's. Every value reaches the store as a parameter.
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class PcbMakerService
{
    /// <summary>The notifications' category, also the push topic.</summary>
    public const string ReportCategory = "pcb-maker-report";

    /// <summary>The address of the list of reports, where the notification leads.</summary>
    public const string ReportsUrl = "/query/pcb-maker-reports";

    public const int MaxNameLength = 80;
    public const int MaxWebsiteLength = 300;
    public const int MaxNotesLength = 2_000;
    public const int MaxViaDrills = 40;

    /// <summary>The largest minimum, in millimetres: no maker asks for more.</summary>
    public const double MaxRule = 10;

    /// <summary>The widest copper a via or a track starts with, and the thickest board, in millimetres.</summary>
    public const double MaxSize = 20;

    /// <summary>The most layers of copper a design can have.</summary>
    public const int MaxCopper = 32;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IOptions<MercatorQuotas> quotas;
    [Inject] private readonly IMercatorAdministrators administrators;
    [Inject] private readonly ISparkNotifier notifier;
    [Inject] private readonly IManager manager;

    /// <summary>Why a user cannot have another maker, or null.</summary>
    public async Task<MercatorRefusal?> NewMakerRefusalAsync(string userId, CancellationToken ct)
    {
        var count = await session.CountAsync(session.Query<PcbMaker>(DrawingService.IndexWait).Where(m => m.CreatedBy == userId && !m.Shared), ct);
        var max = quotas.Value.MaxPcbMakers;
        return count >= max ? new MercatorRefusal(409, "quota.pcbMakers", $"You have {count} makers of your own, the most allowed is {max}. Delete one first.", count, max) : null;
    }

    /// <summary>Why a user cannot send another report, or null.</summary>
    public async Task<MercatorRefusal?> NewReportRefusalAsync(string userId, CancellationToken ct)
    {
        var count = await session.CountAsync(session.Query<PcbMakerReport>(DrawingService.IndexWait).Where(r => r.CreatedBy == userId), ct);
        var max = quotas.Value.MaxPcbMakerReports;
        return count >= max ? new MercatorRefusal(409, "quota.pcbMakerReports", $"You have {count} reports that wait for an administrator, the most allowed is {max}. Delete one first.", count, max) : null;
    }

    /// <summary>Trims the maker's texts and holds its numbers to the rules. The refusal names the attribute.</summary>
    public static void Check(PcbMaker maker)
    {
        maker.Name = maker.Name?.Trim() ?? string.Empty;
        maker.Notes = Clean(maker.Notes);
        maker.Website = Clean(maker.Website);
        if (maker.Name.Length is 0 or > MaxNameLength)
            throw Refused(new(400, "pcbMaker.name", $"A maker's name has 1 to {MaxNameLength} characters.", MaxNameLength), nameof(PcbMaker.Name));
        CheckWebsite(maker.Website, nameof(PcbMaker.Website));
        if (maker.Notes?.Length > MaxNotesLength)
            throw Refused(new(400, "pcbMaker.notes", $"The notes have at most {MaxNotesLength} characters.", MaxNotesLength), nameof(PcbMaker.Notes));

        foreach (var (attribute, value) in new[]
                 {
                     (nameof(PcbMaker.MinClearance), maker.MinClearance),
                     (nameof(PcbMaker.MinTrackWidth), maker.MinTrackWidth),
                     (nameof(PcbMaker.MinDrill), maker.MinDrill),
                     (nameof(PcbMaker.MinAnnularRing), maker.MinAnnularRing),
                     (nameof(PcbMaker.MinViaDrill), maker.MinViaDrill),
                     (nameof(PcbMaker.MinViaAnnularRing), maker.MinViaAnnularRing),
                     (nameof(PcbMaker.MinHoleToHole), maker.MinHoleToHole),
                     (nameof(PcbMaker.CopperToEdge), maker.CopperToEdge),
                     (nameof(PcbMaker.CopperToHole), maker.CopperToHole),
                     (nameof(PcbMaker.SilkToPad), maker.SilkToPad),
                     (nameof(PcbMaker.MinSilkWidth), maker.MinSilkWidth),
                 })
        {
            if (!(value is >= 0 and <= MaxRule))
                throw Refused(new(400, "pcbMaker.rule", $"This is 0 to {Number(MaxRule)} mm.", Number(MaxRule)), attribute);
        }

        foreach (var (attribute, value) in new[]
                 {
                     (nameof(PcbMaker.StartClearance), maker.StartClearance),
                     (nameof(PcbMaker.StartTrackWidth), maker.StartTrackWidth),
                     (nameof(PcbMaker.StartViaDiameter), maker.StartViaDiameter),
                     (nameof(PcbMaker.StartViaDrill), maker.StartViaDrill),
                     (nameof(PcbMaker.MaxBoardThickness), maker.MaxBoardThickness ?? 1),
                 })
        {
            if (!(value is > 0 and <= MaxSize))
                throw Refused(new(400, "pcbMaker.size", $"This is more than 0, and at most {Number(MaxSize)} mm.", Number(MaxSize)), attribute);
        }

        if (maker.MaxCopperLayers is { } layers && layers is not (>= 1 and <= MaxCopper))
            throw Refused(new(400, "pcbMaker.layers", $"A board has 1 to {MaxCopper} layers of copper.", MaxCopper), nameof(PcbMaker.MaxCopperLayers));

        var drills = DrillsOf(maker.ViaDrills)
            ?? throw Refused(new(400, "pcbMaker.viaDrills", $"Write the sizes with spaces between them, such as 0.7 0.9 1.1: at most {MaxViaDrills}, each up to {Number(MaxRule)} mm.", MaxViaDrills, Number(MaxRule)), nameof(PcbMaker.ViaDrills));
        maker.ViaDrills = drills.Count == 0 ? null : string.Join(' ', drills.Select(Number));

        // A new board must pass the maker's own check.
        if (maker.StartClearance < maker.MinClearance)
            throw Below(nameof(PcbMaker.StartClearance), maker.MinClearance);
        if (maker.StartTrackWidth < maker.MinTrackWidth)
            throw Below(nameof(PcbMaker.StartTrackWidth), maker.MinTrackWidth);
        if (maker.StartViaDrill < maker.MinViaDrill)
            throw Below(nameof(PcbMaker.StartViaDrill), maker.MinViaDrill);
        if (drills.Count > 0 && !drills.Contains(maker.StartViaDrill))
            throw Refused(new(400, "pcbMaker.startDrill", "A new board's via has one of the holes the maker has."), nameof(PcbMaker.StartViaDrill));
        if (maker.StartViaDiameter + 1e-9 < maker.StartViaDrill + 2 * maker.MinViaAnnularRing)
            throw Below(nameof(PcbMaker.StartViaDiameter), Math.Round(maker.StartViaDrill + 2 * maker.MinViaAnnularRing, 4));
    }

    /// <summary>Trims a report's texts and holds them to the rules.</summary>
    public static void Check(PcbMakerReport report)
    {
        report.MakerName = report.MakerName?.Trim() ?? string.Empty;
        report.Website = Clean(report.Website);
        report.Remark = Clean(report.Remark);
        if (report.MakerName.Length is 0 or > MaxNameLength)
            throw Refused(new(400, "pcbMaker.name", $"A maker's name has 1 to {MaxNameLength} characters.", MaxNameLength), nameof(PcbMakerReport.MakerName));
        CheckWebsite(report.Website, nameof(PcbMakerReport.Website));
        if (report.Remark?.Length > MaxNotesLength)
            throw Refused(new(400, "pcbMaker.notes", $"The notes have at most {MaxNotesLength} characters.", MaxNotesLength), nameof(PcbMakerReport.Remark));
    }

    /// <summary>
    /// The sizes in a maker's list, smallest first and each once; null when the text is no list of sizes. A comma is a decimal
    /// comma (0,7), as Belgian users type it.
    /// </summary>
    internal static IReadOnlyList<double>? DrillsOf(string? text)
    {
        var sizes = new SortedSet<double>();
        foreach (var part in (text ?? string.Empty).Split([' ', ';', '\t', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (!double.TryParse(part.Replace(',', '.'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var size) || !(size is > 0 and <= MaxRule))
                return null;
            sizes.Add(size);
        }
        return sizes.Count > MaxViaDrills ? null : sizes.ToList();
    }

    /// <summary>
    /// "Make my own copy": a maker the caller reads, as a new one of their own. Null when there is none, the same for another
    /// user's.
    /// </summary>
    public async Task<PcbMaker?> CopyAsync(string makerId, string userId, CancellationToken ct)
    {
        var source = await MakerAsync(makerId, ct);
        if (source is null || !(source.Shared || source.CreatedBy == userId)) return null;
        var mine = await session.ToListAsync(session.Query<PcbMaker>(DrawingService.IndexWait).Where(m => m.CreatedBy == userId || m.Shared), ct);
        var copy = CopyOf(source);
        copy.Name = CodeLibraryService.FreeName(source.Name, mine.Select(m => m.Name));
        return await StoreAsync(copy, userId, ct);
    }

    /// <summary>The id of the maker that a user is themselves: worked out from the account, so there is one however often it is asked.</summary>
    public static string MyselfId(string userId)
        => $"pcbmakers/{new Guid(SHA256.HashData(Encoding.UTF8.GetBytes($"pcb-myself/{userId}")).AsSpan(0, 16)):D}";

    /// <summary>
    /// "Myself" (docs/mercator_pcb_capabilities_PRD.md C-D7): the caller as a maker, made the first time and changed after that. Another way to make vias
    /// brings the numbers of the hand-made maker that has it; the other answers leave every number as it is.
    /// </summary>
    public async Task<IResult> MyselfAsync(string userId, PcbMyselfRequest request, CancellationToken ct)
    {
        if (request.Vias is not ("rivets" or "wires" or "none"))
            return DrawingService.Problem(400, "pcbMaker.vias", "Vias are made of rivets or wires, or there are none.");

        var id = MyselfId(userId);
        var maker = await MakerAsync(id, ct);
        var isNew = maker is null;
        if (isNew && await NewMakerRefusalAsync(userId, ct) is { } refusal)
            return refusal.ToResult();

        maker ??= new PcbMaker { Name = manager.GetTranslatedMessage("app.pcbMakerMyself") };
        if (isNew || ViasOf(maker) != request.Vias)
        {
            var (name, website, notes) = (maker.Name, maker.Website, maker.Notes);
            Fill(maker, PcbMakerStarters.All.Single(m => m.Id == (request.Vias == "rivets" ? PcbMakerStarters.RivetsId : PcbMakerStarters.WiresId)));
            (maker.Name, maker.Website, maker.Notes, maker.CheckedOn) = (name, website, notes, null);
            if (request.Vias == "none") maker.MaxCopperLayers = 1;
        }
        maker.PlatesHoles = request.PlatesHoles;
        maker.ViasUnderParts = request.ViasUnderParts;
        Check(maker);

        maker.ModifiedBy = userId;
        maker.ModifiedAt = DateTimeOffset.UtcNow;
        if (isNew)
        {
            maker.CreatedBy = userId;
            maker.CreatedAt = maker.ModifiedAt;
            await session.StoreAsync(maker, id, ct);
        }
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { id });
    }

    /// <summary>How a hand-made maker joins two sides: what its numbers say.</summary>
    internal static string ViasOf(PcbMaker maker)
        => maker.MaxCopperLayers == 1 ? "none" : maker.ViaDrills is null ? "wires" : "rivets";

    /// <summary>
    /// "Share with everyone", for an administrator. Their own maker, or one that was shared before, becomes everyone's; of
    /// another user's a copy does, so the user keeps their own to change. Null when there is no such maker.
    /// </summary>
    public async Task<PcbMaker?> ShareAsync(string makerId, string administratorId, CancellationToken ct)
    {
        var source = await MakerAsync(makerId, ct);
        if (source is null || source.Shared) return source;
        if (source.CreatedBy == administratorId || source.CreatedBy == MercatorStarter.SystemOwner)
        {
            await SetSharedAsync(source, true, administratorId, ct);
            return source;
        }
        var copy = CopyOf(source);
        copy.Shared = true;
        return await StoreAsync(copy, administratorId, ct);
    }

    /// <summary>"Stop sharing": boards that use the maker keep their numbers.</summary>
    public async Task StopSharingAsync(string makerId, string administratorId, CancellationToken ct)
    {
        if (await MakerAsync(makerId, ct) is { Shared: true } maker)
            await SetSharedAsync(maker, false, administratorId, ct);
    }

    /// <summary>
    /// Tells the administrators about a report. Written in the scope's session and not saved: it commits with the report
    /// (<see cref="ISparkNotifier"/>).
    /// </summary>
    public async Task AnnounceAsync(PcbMakerReport report, CancellationToken ct)
    {
        var ids = await administrators.IdsAsync();
        if (ids.Count == 0) return;
        await notifier.NotifyAsync(new SparkNotification
        {
            UserIds = ids,
            Title = manager.GetTranslatedMessage("app.pcbMakerReportTitle", report.MakerName),
            Body = report.Remark,
            Url = ReportsUrl,
            Category = ReportCategory,
        }, ct);
    }

    /// <summary>The makers of <paramref name="ownerId"/>'s that are not shared: what goes with the account.</summary>
    internal static Task<List<PcbMaker>> OfAsync(ISparkSession session, string ownerId, CancellationToken ct)
        => session.ToListAsync(session.Query<PcbMaker>(DrawingService.IndexWait).Where(m => m.CreatedBy == ownerId && !m.Shared), ct);

    internal static Task<List<PcbMakerReport>> ReportsOfAsync(ISparkSession session, string ownerId, CancellationToken ct)
        => session.ToListAsync(session.Query<PcbMakerReport>(DrawingService.IndexWait).Where(r => r.CreatedBy == ownerId), ct);

    /// <summary>The maker under the id; a document of another collection is none.</summary>
    internal async Task<PcbMaker?> MakerAsync(string makerId, CancellationToken ct)
    {
        var maker = await session.LoadAsync<PcbMaker>(makerId, ct);
        return maker is not null && session.GetStoredCollectionName(maker) == session.GetCollectionName(typeof(PcbMaker)) ? maker : null;
    }

    internal static PcbMaker CopyOf(PcbMaker source)
    {
        var copy = new PcbMaker();
        Fill(copy, source);
        return copy;
    }

    /// <summary>Everything a maker says, without whose it is and whether it is shared.</summary>
    internal static void Fill(PcbMaker target, PcbMaker source)
    {
        target.Name = source.Name;
        target.Website = source.Website;
        target.CheckedOn = source.CheckedOn;
        target.MinClearance = source.MinClearance;
        target.MinTrackWidth = source.MinTrackWidth;
        target.MinDrill = source.MinDrill;
        target.MinAnnularRing = source.MinAnnularRing;
        target.MinViaDrill = source.MinViaDrill;
        target.MinViaAnnularRing = source.MinViaAnnularRing;
        target.MinHoleToHole = source.MinHoleToHole;
        target.CopperToEdge = source.CopperToEdge;
        target.CopperToHole = source.CopperToHole;
        target.SilkToPad = source.SilkToPad;
        target.MinSilkWidth = source.MinSilkWidth;
        target.PlatesHoles = source.PlatesHoles;
        target.ViasUnderParts = source.ViasUnderParts;
        target.ViaDrills = source.ViaDrills;
        target.MaxBoardThickness = source.MaxBoardThickness;
        target.MaxCopperLayers = source.MaxCopperLayers;
        target.StartClearance = source.StartClearance;
        target.StartTrackWidth = source.StartTrackWidth;
        target.StartViaDiameter = source.StartViaDiameter;
        target.StartViaDrill = source.StartViaDrill;
        target.FileNames = source.FileNames;
        target.BottomParts = source.BottomParts;
        target.Notes = source.Notes;
    }

    private async Task SetSharedAsync(PcbMaker maker, bool shared, string administratorId, CancellationToken ct)
    {
        maker.Shared = shared;
        maker.ModifiedBy = administratorId;
        maker.ModifiedAt = DateTimeOffset.UtcNow;
        await session.SaveChangesAsync(ct);
    }

    private async Task<PcbMaker> StoreAsync(PcbMaker maker, string userId, CancellationToken ct)
    {
        Check(maker);
        // The owner: what History stamps on a maker Spark's New stores; this write is not Spark's.
        maker.CreatedBy = maker.ModifiedBy = userId;
        maker.CreatedAt = maker.ModifiedAt = DateTimeOffset.UtcNow;
        await session.StoreAsync(maker, ct);
        await session.SaveChangesAsync(ct);
        return maker;
    }

    private static void CheckWebsite(string? website, string attribute)
    {
        if (website is null) return;
        if (website.Length > MaxWebsiteLength || !Uri.TryCreate(website, UriKind.Absolute, out var address) || (address.Scheme != Uri.UriSchemeHttps && address.Scheme != Uri.UriSchemeHttp))
            throw Refused(new(400, "pcbMaker.website", "A web address starts with https://."), attribute);
    }

    private static MercatorRefusalException Below(string attribute, double least)
        => Refused(new(400, "pcbMaker.below", $"By the maker's own limits this is at least {Number(least)} mm.", Number(least)), attribute);

    private static MercatorRefusalException Refused(MercatorRefusal refusal, string attribute) => new(refusal, attribute);

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    private static string Number(double value) => value.ToString(CultureInfo.InvariantCulture);
}

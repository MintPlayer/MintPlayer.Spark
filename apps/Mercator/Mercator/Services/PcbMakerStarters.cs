using Mercator.Entities;
using Mercator.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// The makers Mercator comes with (docs/mercator_pcb_quality_PRD.md Q-D21g, §6.1 SP5), owned by the system. The fabs' numbers
/// are those of their standard price, from their own pages on the day each names; where a page gives none, the app's own default
/// stands and the notes say so.
/// </summary>
/// <remarks>
/// An administrator may change one and stop sharing it, but not delete it: the next start would bring it back. Once an
/// administrator changed one, it is theirs to keep right, and the seeder leaves it alone.
/// </remarks>
internal static class PcbMakerStarters
{
    public const string JlcpcbId = "pcbmakers/00000000-0000-4000-8000-00000000d211";
    public const string PcbwayId = "pcbmakers/00000000-0000-4000-8000-00000000d212";
    public const string EurocircuitsId = "pcbmakers/00000000-0000-4000-8000-00000000d213";
    public const string Aisler2Id = "pcbmakers/00000000-0000-4000-8000-00000000d214";
    public const string Aisler4Id = "pcbmakers/00000000-0000-4000-8000-00000000d215";
    public const string RivetsId = "pcbmakers/00000000-0000-4000-8000-00000000d216";
    public const string WiresId = "pcbmakers/00000000-0000-4000-8000-00000000d217";

    private static readonly DateOnly Checked = new(2026, 12, 19);

    public static IReadOnlyList<PcbMaker> All { get; } =
    [
        Starter(JlcpcbId, new PcbMaker
        {
            Name = "JLCPCB",
            Website = "https://jlcpcb.com/capabilities/pcb-capabilities",
            MinClearance = 0.1,
            MinTrackWidth = 0.1,
            MinDrill = 0.15,
            MinAnnularRing = 0.18,
            MinViaDrill = 0.15,
            MinViaAnnularRing = 0.05,
            MinHoleToHole = 0.45,
            CopperToEdge = 0.2,
            CopperToHole = 0.2,
            SilkToPad = 0.15,
            MinSilkWidth = 0.15,
            PlatesHoles = true,
            MaxBoardThickness = 4.5,
            MaxCopperLayers = 32,
            StartViaDiameter = 0.6,
            FileNames = EMercatorFabFiles.Jlcpcb,
            BottomParts = EMercatorBottomParts.SeenFromBelow,
            Notes = "Holes of 0.5 mm and more are advised for components. From 4 layers on, a component's ring may be 0.15 mm.",
        }),
        Starter(PcbwayId, new PcbMaker
        {
            Name = "PCBWay",
            Website = "https://www.pcbway.com/capabilities.html",
            MinClearance = 0.1,
            MinTrackWidth = 0.1,
            MinDrill = 0.15,
            MinAnnularRing = 0.15,
            MinViaDrill = 0.15,
            MinViaAnnularRing = 0.15,
            MinHoleToHole = 0.406,
            CopperToEdge = 0.25,
            CopperToHole = 0.2,
            SilkToPad = 0.15,
            MinSilkWidth = 0.15,
            PlatesHoles = true,
            MaxBoardThickness = 3.2,
            MaxCopperLayers = 14,
            StartViaDiameter = 0.6,
            FileNames = EMercatorFabFiles.Pcbway,
            BottomParts = EMercatorBottomParts.SeenFromAbove,
            Notes = "The page gives one ring for every hole, and no gap to a hole without plating; that gap is Mercator's.",
        }),
        Starter(EurocircuitsId, new PcbMaker
        {
            Name = "Eurocircuits (class 6C)",
            Website = "https://www.eurocircuits.com/pcb-design-guidelines/pcb-classification/",
            MinClearance = 0.15,
            MinTrackWidth = 0.15,
            MinDrill = 0.25,
            MinAnnularRing = 0.175,
            MinViaDrill = 0.25,
            MinViaAnnularRing = 0.125,
            MinHoleToHole = 0.25,
            CopperToEdge = 0.25,
            CopperToHole = 0.2,
            SilkToPad = 0.1,
            MinSilkWidth = 0.1,
            PlatesHoles = true,
            MaxBoardThickness = 2.4,
            StartViaDiameter = 0.6,
            FileNames = EMercatorFabFiles.Eurocircuits,
        }),
        Starter(Aisler2Id, new PcbMaker
        {
            Name = "Aisler, 2 layers",
            Website = "https://community.aisler.net/t/3735",
            MinClearance = 0.15,
            MinTrackWidth = 0.2,
            MinDrill = 0.5,
            MinAnnularRing = 0.3,
            MinViaDrill = 0.3,
            MinViaAnnularRing = 0.2,
            MinHoleToHole = 0.3,
            CopperToEdge = 0.3,
            CopperToHole = 0.25,
            SilkToPad = 0.125,
            MinSilkWidth = 0.15,
            PlatesHoles = true,
            MaxBoardThickness = 1.6,
            MaxCopperLayers = 2,
            FileNames = EMercatorFabFiles.Aisler,
        }),
        Starter(Aisler4Id, new PcbMaker
        {
            Name = "Aisler, 4 layers",
            Website = "https://community.aisler.net/t/3733",
            MinClearance = 0.125,
            MinTrackWidth = 0.125,
            MinDrill = 0.5,
            MinAnnularRing = 0.2,
            MinViaDrill = 0.25,
            MinViaAnnularRing = 0.1,
            MinHoleToHole = 0.3,
            CopperToEdge = 0.3,
            CopperToHole = 0.25,
            SilkToPad = 0.125,
            MinSilkWidth = 0.15,
            PlatesHoles = true,
            MaxBoardThickness = 1.6,
            MaxCopperLayers = 4,
            StartViaDiameter = 0.6,
            FileNames = EMercatorFabFiles.Aisler,
        }),
        // Rivets pressed into the holes (Bungard's Favorit): the two sides are lit one after the other, so a via needs a wide ring.
        Starter(RivetsId, new PcbMaker
        {
            Name = "Hand-made, rivets",
            Website = "https://www.bungard.nl/",
            MinClearance = 0.4,
            MinTrackWidth = 0.4,
            MinDrill = 0.6,
            MinAnnularRing = 0.4,
            MinViaDrill = 0.7,
            MinViaAnnularRing = 0.5,
            MinHoleToHole = 1,
            CopperToEdge = 0.5,
            CopperToHole = 0.4,
            SilkToPad = 0.2,
            MinSilkWidth = 0.2,
            ViaDrills = "0.7 0.9 1.1 1.5 1.7 2",
            MaxBoardThickness = 1.6,
            MaxCopperLayers = 2,
            StartClearance = 0.4,
            StartTrackWidth = 0.6,
            StartViaDiameter = 3,
            StartViaDrill = 0.9,
            Notes = "The hole of a via is the drill for a rivet: 0.1 mm wider than its outside (rivets of 0.6, 0.8, 1.0, 1.4, 1.6 and 1.9 mm). The press is made for boards up to 1.5 mm.",
        }),
        // A bit of wire through the hole, soldered on both sides: no part lies flat on the solder. A rivet is pressed flat.
        Starter(WiresId, new PcbMaker
        {
            Name = "Hand-made, wires",
            CheckedOn = null,
            MinClearance = 0.4,
            MinTrackWidth = 0.4,
            MinDrill = 0.6,
            MinAnnularRing = 0.4,
            MinViaDrill = 0.6,
            MinViaAnnularRing = 0.5,
            MinHoleToHole = 1,
            CopperToEdge = 0.5,
            CopperToHole = 0.4,
            SilkToPad = 0.2,
            MinSilkWidth = 0.2,
            ViasUnderParts = false,
            MaxCopperLayers = 2,
            StartClearance = 0.4,
            StartTrackWidth = 0.6,
            StartViaDiameter = 2.5,
            StartViaDrill = 0.8,
            Notes = "A via is a piece of wire through the board, soldered on both sides.",
        }),
    ];

    public static bool IsStarter(string? id) => All.Any(m => string.Equals(m.Id, id, StringComparison.OrdinalIgnoreCase));

    private static PcbMaker Starter(string id, PcbMaker maker)
    {
        maker.Id = id;
        maker.Shared = true;
        if (maker.Website is not null) maker.CheckedOn = Checked;
        maker.CreatedBy = maker.ModifiedBy = MercatorStarter.SystemOwner;
        // The same rules as a user's: a wrong number here fails the start, and a test first.
        PcbMakerService.Check(maker);
        return maker;
    }
}

/// <summary>
/// Puts <see cref="PcbMakerStarters"/> in the store once the host has started: those it lacks, and those that nobody changed and
/// that this version says otherwise.
/// </summary>
public sealed partial class PcbMakerSeeder : IHostedLifecycleService
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ILogger<PcbMakerSeeder> logger;

    private const int Attempts = 5;

    public async Task StartedAsync(CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                if (await SeedAsync(cancellationToken) is var written and > 0)
                    logger.LogInformation("{Count} makers of circuit boards seeded.", written);
                return;
            }
            catch (SparkStoreConcurrencyException) when (attempt < Attempts)
            {
                // Another instance seeded in between; read again.
            }
        }
    }

    public Task StartingAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StoppingAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public Task StoppedAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>One pass: how many documents were added or refreshed.</summary>
    internal async Task<int> SeedAsync(CancellationToken cancellationToken)
    {
        using var session = store.OpenSession();
        session.OptimisticConcurrency = true;
        var stored = await session.LoadAsync<PcbMaker>(PcbMakerStarters.All.Select(m => m.Id!), cancellationToken);
        var now = DateTimeOffset.UtcNow;
        var written = 0;
        foreach (var starter in PcbMakerStarters.All)
        {
            if (stored.GetValueOrDefault(starter.Id!) is not { } existing)
            {
                var created = PcbMakerService.CopyOf(starter);
                created.Shared = true;
                created.CreatedBy = created.ModifiedBy = starter.CreatedBy;
                created.CreatedAt = created.ModifiedAt = now;
                // An empty version: the write fails if the document appeared in the meantime.
                await session.StoreAsync(created, string.Empty, starter.Id!, cancellationToken);
                written++;
            }
            else if (existing.ModifiedBy == MercatorStarter.SystemOwner && !Same(existing, starter))
            {
                PcbMakerService.Fill(existing, starter);
                existing.ModifiedAt = now;
                written++;
            }
        }
        if (written > 0) await session.SaveChangesAsync(cancellationToken);
        return written;
    }

    private static bool Same(PcbMaker a, PcbMaker b) => Says(a) == Says(b);

    private static string Says(PcbMaker maker)
    {
        var bare = PcbMakerService.CopyOf(maker);
        return System.Text.Json.JsonSerializer.Serialize(bare);
    }
}

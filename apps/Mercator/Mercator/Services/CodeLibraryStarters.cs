using Mercator.Entities;
using Mercator.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace Mercator.Services;

/// <summary>
/// The starter code libraries (docs/mercator_surveying_PRD.md D32), owned by the system as the starter style drawing is:
/// everyone reads them, nobody changes them, and a user makes a copy to have one of their own. The codes are Pythagoras'
/// own, those of a surveying office that works with Trimble and agreed to share them (Q4), and a list of ours. The
/// descriptions, layers and colours are ours, and the symbols and line styles are the starter style drawing's. Names are
/// Dutch, as the codes are short for Dutch words.
/// </summary>
internal static class CodeLibraryStarters
{
    public const string PythagorasId = "codelibraries/00000000-0000-4000-8000-00000000d321";
    public const string TrimbleId = "codelibraries/00000000-0000-4000-8000-00000000d322";
    public const string CivilId = "codelibraries/00000000-0000-4000-8000-00000000d323";

    private const string Buildings = "Gebouwen";
    private const string Boundaries = "Grenzen";
    private const string Roads = "Wegen";
    private const string Enclosures = "Afsluitingen";
    private const string Green = "Groen";
    private const string Utilities = "Nutsvoorzieningen";
    private const string Sewer = "Riolering";
    private const string Relief = "Reliëf";
    private const string Water = "Water";
    private const string Survey = "Opmeting";

    private const string Red = "#ff0000";
    private const string Forest = "#008000";
    private const string Blue = "#0000ff";
    private const string Brown = "#a05000";
    private const string Grey = "#808080";

    // Two of Mercator's own linetypes (mercator-render's BUILT_IN_LINETYPES): ISO's dashed and dash-dotted line.
    private const string Dashed = "ISO02W100";
    private const string DashDot = "ISO10W100";

    public static IReadOnlyList<CodeLibrary> All { get; } =
    [
        // Trimble comes first: of two libraries that fit a survey equally, the first in the list is taken (docs/mercator_leftovers_PRD.md D15).
        Starter(TrimbleId, "Trimble", EMercatorCodeWriting.Spaced, TrimbleFeatures(),
            [Word("s", EMercatorLineAction.Start), Word("e", EMercatorLineAction.End), Word("c", EMercatorLineAction.Close), Word("sta", EMercatorLineAction.ArcStart), Word("eta", EMercatorLineAction.ArcEnd)]),
        Starter(PythagorasId, "Pythagoras", EMercatorCodeWriting.Glued, PythagorasFeatures(),
            [Word("s", EMercatorLineAction.Start), Word("e", EMercatorLineAction.End), Word("c", EMercatorLineAction.Close), Word("b", EMercatorLineAction.ArcPoint)]),
        Starter(CivilId, "Civil 3D", EMercatorCodeWriting.Spaced, OwnFeatures(),
            [Word("B", EMercatorLineAction.Start), Word("E", EMercatorLineAction.End), Word("CLS", EMercatorLineAction.Close), Word("BC", EMercatorLineAction.ArcStart), Word("EC", EMercatorLineAction.ArcEnd)]),
    ];

    public static CodeLibrary? Find(string? id) => All.FirstOrDefault(l => string.Equals(l.Id, id, StringComparison.OrdinalIgnoreCase));

    public static bool IsStarter(string? id) => Find(id) is not null;

    private static CodeLibrary Starter(string id, string name, EMercatorCodeWriting writing, List<CodeFeature> features, List<CodeWord> words) => new()
    {
        Id = id,
        Name = name,
        Writing = writing,
        Features = features,
        Words = words,
        CreatedBy = MercatorStarter.SystemOwner,
        ModifiedBy = MercatorStarter.SystemOwner,
    };

    private static CodeWord Word(string word, EMercatorLineAction action) => new() { Id = word.ToLowerInvariant(), Word = word, Action = action };

    private static string Item(string name) => $"{StarterCatalogue.GroupName}${name}";

    // A row's key is its code, so that a deploy writes the same document.
    private static CodeFeature Point(string code, string name, string layer, string? symbol = null, string? color = null) => new()
    {
        Id = code,
        Code = code,
        Name = name,
        Kind = EMercatorFeatureKind.Point,
        Layer = layer,
        Color = color,
        Symbol = symbol is null ? null : Item(symbol),
    };

    private static CodeFeature Line(string code, string name, string layer, string? style = null, string? color = null, double? weight = null, EMercatorFeatureKind kind = EMercatorFeatureKind.Line) => new()
    {
        Id = code,
        Code = code,
        Name = name,
        Kind = kind,
        Layer = layer,
        Color = color,
        LineWeight = weight,
        LineStyle = style,
    };

    private static List<CodeFeature> PythagorasFeatures() =>
    [
        Line("gb", "Gebouw", Buildings, color: Red, weight: 0.35),
        Line("pg", "Perceelsgrens", Boundaries, DashDot, Red),
        Line("am", "Muur als afsluiting", Enclosures, Item("Wall")),
        Line("ad", "Draadafsluiting", Enclosures, Item("Fence")),
        Line("ab", "Betonafsluiting", Enclosures),
        Line("aw", "Weideafsluiting", Enclosures, Item("Fence"), Forest),
        Line("ah", "Haag", Green, Item("Hedge"), Forest),
        Line("as", "As van de weg", Roads, DashDot, Grey),
        Line("bs", "Boordsteen", Roads, weight: 0.25),
        Line("wg", "Weggoot", Roads),
        Line("ks", "Kantstrook", Roads),
        Line("kv", "Rand van de verharding", Roads),
        Line("gr", "Gracht", Water, color: Blue),
        Line("tb", "Talud, bovenkant", Relief, Item("Slope"), Brown),
        Line("to", "Talud, onderkant", Relief, Dashed, Brown),
        Line("ml", "Meetlijn", Survey, Dashed, Grey),
        Point("bl", "Loofboom", Green, "Tree", Forest),
        Point("bf", "Fruitboom", Green, "Tree", Forest),
        Point("bn", "Naaldboom", Green, "Tree", Forest),
        Point("ip", "Inspectieput", Sewer, "Manhole"),
        Point("sk", "Straatkolk", Sewer, "Square open"),
        Point("bk", "Brandkraan", Utilities, "Hydrant", Red),
        Point("sm", "Sleutelmond", Utilities, "Round open"),
        Point("tv", "Kabeltelevisie", Utilities, "Square open"),
        Point("vp", "Verlichtingspaal", Utilities, "Lamp post"),
        Point("ep", "Elektriciteitspaal", Utilities, "Pole"),
        Point("cp", "Elektriciteitspaal met verlichting", Utilities, "Lamp post"),
        Point("vl", "Verkeerslicht", Roads, "Pole"),
        Point("vt", "Verkeersbord", Roads, "Triangle"),
        Point("ap", "Afsluitpaaltje", Roads, "Round open"),
        Point("gp", "Grenspaal", Boundaries, "Boundary stone", Red),
        Point("dh", "Dorpel van een huis", Buildings),
        Point("dg", "Dorpel van een garage", Buildings),
        Point("v", "Veelhoekspunt", Survey, "Measuring point"),
        Point("gv", "Veelhoekspunt, gekend", Survey, "Measuring point"),
        Point("ov", "Veelhoekspunt, ongekend", Survey, "Measuring point"),
        Point("z", "Hoogtepunt", Relief),
        // Pythagoras draws these from two or three points. Until Mercator does, they are points.
        Point("ke", "Kast elektriciteit", Utilities),
        Point("kg", "Kast gas", Utilities),
        Point("kt", "Kast televisie", Utilities),
        Point("km", "Kop van een muur", Enclosures),
        Point("st", "Stal", Buildings),
        Point("c", "Tekst", Survey),
    ];

    private static List<CodeFeature> TrimbleFeatures() =>
    [
        Line("gb", "Gebouw", Buildings, color: Red, weight: 0.35),
        Line("gd", "Deel van een gebouw", Buildings, color: Red),
        Line("go", "Opening in een gevel", Buildings),
        Line("gs", "Schrijnwerk van een gebouw", Buildings),
        Line("gn", "Nok van een dak", Buildings, Dashed),
        Line("gk", "Kroonlijst", Buildings, Dashed),
        Line("ok", "Overkapping of luifel", Buildings, Dashed),
        Line("pg", "Perceelsgrens", Boundaries, DashDot, Red),
        Line("af", "Afsluiting", Enclosures, Item("Fence")),
        Line("hg", "Haag", Green, Item("Hedge"), Forest),
        Line("kb", "Rand van de begroeiing", Green, Dashed, Forest),
        Line("aw", "As van de weg", Roads, DashDot, Grey),
        Line("bs", "Boordsteen", Roads, weight: 0.25),
        Line("wg", "Watergreppel", Roads),
        Line("ks", "Kantstrook", Roads),
        Line("kv", "Rand van de verharding", Roads),
        Line("vr", "Vangrail", Roads, DashDot),
        Line("zp", "Zebrapad", Roads),
        Line("sr", "Spoor", Roads, Item("Railway")),
        Line("rw", "Riolering voor regenwater (RWA)", Sewer, color: Blue),
        Line("dw", "Riolering voor afvalwater (DWA)", Sewer, color: Brown),
        Line("gm", "Gemengde riolering", Sewer, Dashed, Grey),
        Line("tb", "Talud, bovenkant", Relief, Item("Slope"), Brown),
        Line("to", "Talud, onderkant", Relief, Dashed, Brown),
        Line("wa", "As van een waterloop", Water, DashDot, Blue),
        Line("tw", "Talud van een waterloop", Water, Item("Slope"), Blue),
        Line("wl", "Waterlijn", Water, color: Blue),
        Line("ml", "Meetlijn", Survey, Dashed, Grey),
        Line("kt", "Kast", Utilities, kind: EMercatorFeatureKind.Area),
        Point("bl", "Loofboom", Green, "Tree", Forest),
        Point("bn", "Naaldboom", Green, "Tree", Forest),
        Point("bf", "Fruitboom", Green, "Tree", Forest),
        Point("ip", "Inspectieput", Sewer, "Manhole"),
        Point("ws", "Waterslikker", Sewer, "Square open"),
        Point("ha", "Huisaansluiting", Sewer, "Square"),
        Point("sk", "Straatkap", Utilities, "Round open"),
        Point("bk", "Brandkraan", Utilities, "Hydrant", Red),
        Point("vp", "Verlichtingspaal", Utilities, "Lamp post"),
        Point("ep", "Elektriciteitspaal", Utilities, "Pole"),
        Point("vb", "Verkeersbord", Roads, "Triangle"),
        Point("vh", "Verharding", Roads),
        Point("gp", "Grenspaal", Boundaries, "Boundary stone", Red),
        Point("dh", "Dorpel van een huis", Buildings),
        Point("dg", "Dorpel van een garage", Buildings),
        Point("v", "Veelhoekspunt", Survey, "Measuring point"),
        Point("z", "Hoogtepunt", Relief),
        Point("co", "Opmerking", Survey),
    ];

    private static List<CodeFeature> OwnFeatures() =>
    [
        Line("gb", "Gebouw", Buildings, color: Red, weight: 0.35),
        Line("pg", "Perceelsgrens", Boundaries, DashDot, Red),
        Line("mu", "Muur", Enclosures, Item("Wall")),
        Line("dr", "Draadafsluiting", Enclosures, Item("Fence")),
        Line("hg", "Haag", Green, Item("Hedge"), Forest),
        Line("bo", "Boordsteen", Roads, weight: 0.25),
        Line("gt", "Goot", Roads),
        Line("vh", "Rand van de verharding", Roads),
        Line("wa", "As van de weg", Roads, DashDot, Grey),
        Line("sp", "Spoor", Roads, Item("Railway")),
        Line("gr", "Gracht", Water, color: Blue),
        Line("wl", "Waterlijn", Water, color: Blue),
        Line("vv", "Vijver", Water, color: Blue, kind: EMercatorFeatureKind.Area),
        Line("bt", "Talud, bovenkant", Relief, Item("Slope"), Brown),
        Line("ot", "Talud, onderkant", Relief, Dashed, Brown),
        Line("ml", "Meetlijn", Survey, Dashed, Grey),
        Point("bm", "Boom", Green, "Tree", Forest),
        Point("ip", "Inspectieput", Sewer, "Manhole"),
        Point("sk", "Straatkolk", Sewer, "Square open"),
        Point("hy", "Hydrant", Utilities, "Hydrant", Red),
        Point("lp", "Lichtmast", Utilities, "Lamp post"),
        Point("pa", "Paal", Utilities, "Pole"),
        Point("vk", "Verkeersbord", Roads, "Triangle"),
        Point("gs", "Grenspaal", Boundaries, "Boundary stone", Red),
        Point("mp", "Vast punt", Survey, "Measuring point"),
        Point("hp", "Hoogtepunt", Relief),
    ];
}

/// <summary>
/// Seeds the starter code libraries once the host has started, and again when a deploy changed one. Idempotent and safe
/// on several instances, as the starter style drawing's seeder is (<see cref="MercatorStarterSeeder"/>).
/// </summary>
public sealed partial class CodeLibrarySeeder : IHostedLifecycleService
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ILogger<CodeLibrarySeeder> logger;

    private const int Attempts = 5;

    public async Task StartedAsync(CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                if (await SeedAsync(cancellationToken) is var written and > 0)
                    logger.LogInformation("{Count} starter code libraries seeded.", written);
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
        var stored = await session.LoadAsync<CodeLibrary>(CodeLibraryStarters.All.Select(l => l.Id!), cancellationToken);
        var now = DateTimeOffset.UtcNow;
        var written = 0;
        foreach (var starter in CodeLibraryStarters.All)
        {
            if (stored.GetValueOrDefault(starter.Id!) is not { } existing)
            {
                var created = new CodeLibrary { CreatedBy = starter.CreatedBy, CreatedAt = now };
                Fill(created, starter, now);
                // An empty version: the write fails if the document appeared in the meantime.
                await session.StoreAsync(created, string.Empty, starter.Id!, cancellationToken);
                written++;
            }
            else if (!Same(existing, starter))
            {
                existing.CreatedBy = starter.CreatedBy;
                Fill(existing, starter, now);
                written++;
            }
        }
        if (written > 0) await session.SaveChangesAsync(cancellationToken);
        return written;
    }

    private static void Fill(CodeLibrary target, CodeLibrary starter, DateTimeOffset now)
    {
        target.Name = starter.Name;
        target.Writing = starter.Writing;
        target.Features = starter.Features;
        target.Words = starter.Words;
        target.ModifiedBy = starter.ModifiedBy;
        target.ModifiedAt = now;
    }

    private static bool Same(CodeLibrary a, CodeLibrary b)
    {
        var (x, y) = (CodeLibraryService.Answer(a), CodeLibraryService.Answer(b));
        return a.CreatedBy == b.CreatedBy && x.Name == y.Name && x.Writing == y.Writing && x.Features.SequenceEqual(y.Features) && x.Words.SequenceEqual(y.Words);
    }
}

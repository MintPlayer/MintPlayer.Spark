using System.IO.Compression;
using System.Text.Json.Nodes;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Runs Mercator (<c>apps/Mercator</c>) on <see cref="SparkAppTestHost"/>, for the viewer's tests at a desktop's, a
/// tablet's and a phone's size (<c>docs/mercator_PRD.md</c> §6, Stage 1). The app serves its built bundle, as
/// production does: the import, the WebGL viewer and the measuring tools all run in the browser.
/// </summary>
public sealed class MercatorTestHost : SparkAppTestHost
{
    public static readonly SparkAppDescriptor Mercator = new(
        AppName: "Mercator",
        ProjectDirectory: Path.Combine("apps", "Mercator", "Mercator"),
        ProjectFileName: "Mercator.csproj",
        DatabasePrefix: "SparkMercatorE2E",
        CoverageSlug: "mercator")
    {
        UsesMailPickup = true,
        MapsForBrowserCoverage = true,
        // The bundle holds the Mercator libraries too, from source (tsconfig.base.json): the stale-bundle check reads them.
        BundleSourceRoots =
        [
            Path.Combine("libs", "node_packages", "ng-spark"),
            Path.Combine("libs", "mercator"),
        ],
    };

    public MercatorTestHost() : base(Mercator) { }

    public static string RepositoryRoot => FindRepoRoot();

    /// <summary>The built bundle the host serves, and, when browser coverage is on, its source maps.</summary>
    public static string BundleDirectory => Path.Combine(FindRepoRoot(), Mercator.ProjectDirectory, Mercator.ClientAppDirectory, Mercator.BundleOutputDirectory);

    /// <summary>Mercator's administrators: they alone see the reported files (<c>MercatorAccess.AdministratorGroup</c>).</summary>
    protected override string AdminGroup => "Administrator";

    protected override Task ConfigureAppSettings(JsonObject settings, SparkAppHostContext context)
    {
        settings["Spark"]!["Auth"] = new JsonObject { ["PublicBaseUrl"] = context.HttpsUrl };
        settings["Mercator"] = new JsonObject
        {
            ["PublicBaseUrl"] = context.HttpsUrl,
            ["PasskeyServerDomain"] = "localhost",
        };
        return Task.CompletedTask;
    }

    /// <summary>
    /// The user said "I don't know yet" to "Who makes your boards?" (<c>docs/mercator_pcb_capabilities_PRD.md</c> C-D25), so that no window opens over
    /// their first design. The E2E project does not reference Mercator's library, so the document is written by its id and its field's name.
    /// </summary>
    public async Task SeedNoPcbMakerAsync(string userId)
    {
        using var store = OpenAppStore();
        using var session = store.OpenAsyncSession();
        var settings = new SeededPcbMaker();
        await session.StoreAsync(settings, $"MercatorUserSettings/{userId}");
        session.Advanced.GetMetadataFor(settings)["@collection"] = "MercatorUserSettings";
        session.Advanced.GetMetadataFor(settings).Remove("Raven-Clr-Type");
        await session.SaveChangesAsync();
    }

    private sealed class SeededPcbMaker
    {
        public string PcbMaker { get; set; } = string.Empty;
    }

    /// <summary>
    /// A drawing of one line, from (152000, 168000) to (152010, 168005) on a green layer: the S4 corpus's
    /// <c>line.dxf</c> (<c>libs/mercator/cad/conformance/s4-samples.zip</c>, synthetic). Its header gives no extents,
    /// so zooming to the extents fits the line itself, and its midpoint is at the canvas's centre.
    /// </summary>
    public static byte[] LineDrawing()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "MintPlayer.Spark.slnx")))
            directory = directory.Parent;
        if (directory is null) throw new InvalidOperationException("The repository's root was not found above the test's output.");
        using var archive = ZipFile.OpenRead(Path.Combine(directory.FullName, "libs", "mercator", "cad", "conformance", "s4-samples.zip"));
        using var stream = archive.GetEntry("line.dxf")!.Open();
        using var copy = new MemoryStream();
        stream.CopyTo(copy);
        return copy.ToArray();
    }

    /// <summary>
    /// <see cref="LineDrawing"/> with one linear DIMENSION of a measured 6 m, from (152002, 168006.5) to (152008, 168006.5),
    /// its dimension line at y 168008. That lies in the clear strip between the first and the second line, inside the lines'
    /// extents, so the view opens as on <c>line.dxf</c>. The dimension has the anonymous block <c>*D1</c> that a program such as
    /// AutoCAD writes (one line and the text "6.00"). Invented data (annotation PRD scenario 5).
    /// </summary>
    public static byte[] DimensionDrawing()
    {
        var text = System.Text.Encoding.Latin1.GetString(LineDrawing());
        var nl = text.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        string Join(params string[] lines) => string.Join(nl, lines) + nl;

        // The block's record goes in the BLOCK_RECORD table, before the end of that table.
        var table = text.IndexOf($"  2{nl}BLOCK_RECORD{nl}", StringComparison.Ordinal);
        var tableEnd = text.IndexOf($"  0{nl}ENDTAB", table, StringComparison.Ordinal);
        var record = Join("  0", "BLOCK_RECORD", "  5", "2000", "330", "9", "100", "AcDbSymbolTableRecord", "100", "AcDbBlockTableRecord", "  2", "*D1", " 70", "0", "280", "1", "281", "0");
        text = text.Insert(tableEnd, record);

        // The block itself, before the end of the BLOCKS section.
        var blocks = text.IndexOf($"  2{nl}BLOCKS{nl}", StringComparison.Ordinal);
        var blocksEnd = text.IndexOf($"  0{nl}ENDSEC", blocks, StringComparison.Ordinal);
        var block = Join(
            "  0", "BLOCK", "  5", "2001", "330", "2000", "100", "AcDbEntity", "  8", "0", "100", "AcDbBlockBegin", "  2", "*D1", " 70", "1",
            " 10", "0.0", " 20", "0.0", " 30", "0.0", "  3", "*D1", "  1", "",
            "  0", "LINE", "  5", "2002", "330", "2000", "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbLine",
            " 10", "152002.0", " 20", "168008.0", " 30", "0.0", " 11", "152008.0", " 21", "168008.0", " 31", "0.0",
            "  0", "MTEXT", "  5", "2003", "330", "2000", "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbMText",
            " 10", "152005.0", " 20", "168008.6", " 30", "0.0", " 40", "0.5", " 71", "5", "  1", "6.00",
            "  0", "ENDBLK", "  5", "2004", "330", "2000", "100", "AcDbEntity", "  8", "0", "100", "AcDbBlockEnd");
        text = text.Insert(blocksEnd, block);

        // The dimension, at the end of model space.
        var entities = text.IndexOf($"{nl}ENTITIES{nl}", StringComparison.Ordinal);
        var entitiesEnd = text.IndexOf($"{nl}  0{nl}ENDSEC", entities, StringComparison.Ordinal) + nl.Length;
        var dimension = Join(
            "  0", "DIMENSION", "  5", "2005", "330", "17", "100", "AcDbEntity", "  8", "SURVEY", "100", "AcDbDimension",
            "  2", "*D1", " 10", "152008.0", " 20", "168008.0", " 30", "0.0", " 11", "152005.0", " 21", "168008.6", " 31", "0.0",
            " 70", "0", " 71", "5", " 42", "6.0", "  3", "Standard",
            "100", "AcDbAlignedDimension", " 13", "152002.0", " 23", "168006.5", " 33", "0.0", " 14", "152008.0", " 24", "168006.5", " 34", "0.0",
            " 50", "0.0", "100", "AcDbRotatedDimension");
        text = text.Insert(entitiesEnd, dimension);

        // The handle seed stays past every handle in the file.
        text = System.Text.RegularExpressions.Regex.Replace(text, @"(\$HANDSEED\r?\n  5\r?\n)[0-9A-Fa-f]+", "${1}2010");
        return System.Text.Encoding.Latin1.GetBytes(text);
    }
}

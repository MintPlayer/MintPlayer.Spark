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
}

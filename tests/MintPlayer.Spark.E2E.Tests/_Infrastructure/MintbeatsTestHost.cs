using System.Text.Json.Nodes;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Runs Cadenza (<c>apps/Cadenza</c>) on <see cref="SparkAppTestHost"/>, serving its built bundle as production does
/// (<c>docs/cadenza_PRD.md</c> §8, M2). No instrument bank: a test that plays needs one of its own.
/// </summary>
public sealed class CadenzaTestHost : SparkAppTestHost
{
    public static readonly SparkAppDescriptor Cadenza = new(
        AppName: "Cadenza",
        ProjectDirectory: Path.Combine("apps", "Cadenza", "Cadenza"),
        ProjectFileName: "Cadenza.csproj",
        DatabasePrefix: "SparkCadenzaE2E",
        CoverageSlug: "cadenza")
    {
        UsesMailPickup = true,
        BundleSourceRoots =
        [
            Path.Combine("libs", "node_packages", "ng-spark"),
            Path.Combine("libs", "music"),
        ],
    };

    public CadenzaTestHost() : base(Cadenza) { }

    protected override Task ConfigureAppSettings(JsonObject settings, SparkAppHostContext context)
    {
        settings["Spark"]!["Auth"] = new JsonObject { ["PublicBaseUrl"] = context.HttpsUrl };
        settings["Cadenza"] = new JsonObject
        {
            ["PasskeyServerDomain"] = "localhost",
            ["Gallery"] = new JsonObject { ["Enabled"] = true },
        };
        return Task.CompletedTask;
    }
}

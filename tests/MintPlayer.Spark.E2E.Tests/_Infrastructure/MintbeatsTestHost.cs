using System.Text.Json.Nodes;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Runs Mintbeats (<c>apps/Mintbeats</c>) on <see cref="SparkAppTestHost"/>, serving its built bundle as production does
/// (<c>docs/mintbeats_PRD.md</c> §8, M2). No instrument bank: a test that plays needs one of its own.
/// </summary>
public sealed class MintbeatsTestHost : SparkAppTestHost
{
    public static readonly SparkAppDescriptor Mintbeats = new(
        AppName: "Mintbeats",
        ProjectDirectory: Path.Combine("apps", "Mintbeats", "Mintbeats"),
        ProjectFileName: "Mintbeats.csproj",
        DatabasePrefix: "SparkMintbeatsE2E",
        CoverageSlug: "mintbeats")
    {
        UsesMailPickup = true,
        BundleSourceRoots =
        [
            Path.Combine("libs", "node_packages", "ng-spark"),
            Path.Combine("libs", "music"),
        ],
    };

    public MintbeatsTestHost() : base(Mintbeats) { }

    protected override Task ConfigureAppSettings(JsonObject settings, SparkAppHostContext context)
    {
        settings["Spark"]!["Auth"] = new JsonObject { ["PublicBaseUrl"] = context.HttpsUrl };
        settings["Mintbeats"] = new JsonObject
        {
            ["PasskeyServerDomain"] = "localhost",
            ["Gallery"] = new JsonObject { ["Enabled"] = true },
        };
        return Task.CompletedTask;
    }
}

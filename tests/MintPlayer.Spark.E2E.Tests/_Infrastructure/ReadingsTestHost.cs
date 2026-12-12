using System.Text.Json.Nodes;

namespace MintPlayer.Spark.E2E.Tests._Infrastructure;

/// <summary>
/// Runs the replication demo (<c>apps/Readings</c>, #756 D11) on <see cref="SparkAppTestHost"/>, on a database of its own
/// on the PostgreSQL test server, as SqlDemo's consumer: it keeps a copy of SqlDemo's authors. The two hosts share the
/// registry <see cref="SqlDemoE2ECollectionFixture"/> creates.
/// </summary>
public sealed class ReadingsTestHost : SparkAppTestHost
{
    public static readonly SparkAppDescriptor Readings = new(
        AppName: "Readings",
        ProjectDirectory: Path.Combine("apps", "Readings", "Readings"),
        ProjectFileName: "Readings.csproj",
        // A PostgreSQL database name: lower case, so it needs no quoting in psql.
        DatabasePrefix: "readings_e2e",
        CoverageSlug: "readings")
    {
        Store = SparkAppStore.PostgreSql,
        UsesMailPickup = true,
    };

    public ReadingsTestHost() : base(Readings) { }

    /// <summary>The replication registry, shared with SqlDemo's host; set before <see cref="SparkAppTestHost.InitializeAsync"/>.</summary>
    public string? ModulesConnectionString { get; set; }

    /// <summary>The <c>ObjectTypeId</c>s and query ids in <c>apps/Readings/Readings/App_Data/Model</c>.</summary>
    public static readonly Guid AuthorTypeId = Guid.Parse("be3dec31-db96-46b3-b5a0-b29c01c4877e");
    public static readonly Guid ReadingTypeId = Guid.Parse("0fbb72bb-28d0-4a34-a670-1a12432ed6c9");
    public static readonly Guid GetAuthorsQueryId = Guid.Parse("f6c0aa66-2361-46b0-9255-e1fb9b5ad411");
    public static readonly Guid GetReadingsQueryId = Guid.Parse("a55ea69f-f16f-4c79-aaef-b194b1169bb2");

    protected override Task ConfigureAppSettings(JsonObject settings, SparkAppHostContext context)
    {
        // Outside Development an account mail is refused without it: registration sends a confirmation.
        settings["Spark"]!["Auth"] = new JsonObject { ["PublicBaseUrl"] = context.HttpsUrl };
        SqlDemoModules.Configure(settings, context, "Readings", ModulesConnectionString);
        return Task.CompletedTask;
    }
}

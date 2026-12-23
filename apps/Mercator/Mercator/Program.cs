using System.Text.RegularExpressions;
using Mercator;
using Mercator.Endpoints;
using Mercator.Services;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.AspNetCore.SpaServices.Extensions;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Commands;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.EditorHosting;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.FileSystem;
using MintPlayer.Spark.Files.Sessions;
using MintPlayer.Spark.History;
using MintPlayer.Spark.Legal;
using MintPlayer.Spark.MailManager;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Notifications;

var builder = WebApplication.CreateBuilder(args);

// mercator.mintplayer.com (docs/mercator_PRD.md). Production: Data Protection and forwarded headers come from
// Spark:DataProtection and Spark:ForwardedHeaders in the deployment's environment, never from appsettings.json.
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.UseRavenDb();
    spark.UseContext<MercatorContext>();
    spark.AddActions();
    spark.AddAccessRules();

    spark.AddAuthentication<SparkUser>(auth =>
    {
        auth.LocalCredentials = SparkLocalCredentials.Full;
        auth.Passkeys = SparkPasskeys.Enabled;
        auth.PasskeyServerDomain = builder.Configuration["Mercator:PasskeyServerDomain"];
        auth.AuthenticatorIssuer = "Mercator";
    });
    // Google, Microsoft, GitHub, … from Spark:Auth:Providers (D15); the secrets are in user secrets or the .env.
    spark.AddExternalProviders(builder.Configuration);
    // Who operates Mercator, for /privacy, /terms and /about (D26, PRD §5.27): Spark:Legal, from the server's .env.
    spark.AddLegal();

    // Spark's per-IP budget, also over the editor's API, and the viewer's reads on a budget of their own.
    spark.AddRateLimiter(MercatorRateLimits.ConfigureSparkLimiter);

    // A drawing's news, for the tabs that have it open or show it (docs/spark_live_channels_PRD.md): over the one live socket of each tab.
    spark.AddLiveChannels();

    spark.AddMessaging();
    spark.AddMailManager();
    // The bell's stored notifications: a new version of the terms and the privacy policy is announced there once per account
    // (docs/mercator_leftovers_PRD.md D31). security.json binds "notifications:users" to the signed-in users.
    // In the bell only (owner, G8): no mail and no push. App_Data/programUnits.json therefore takes the library's menu group
    // (preferences, push devices) out; the bell links to all notifications itself.
    spark.AddNotifications(options =>
    {
        options.Defaults.Email = false;
        options.Defaults.Push = false;
    });
    spark.AddHistory();
    // The classes in Migrations/, once each, at startup.
    spark.AddMigrations();

    // D34: an import is an upload session; batches of cells and head chunks, then one commit (§5.14, §5.15).
    // §5.28: a "didn't open right" report's file arrives the same way, into the report's attachments.
    spark.AddUploadSessions(sessions => sessions
        .AddHandler<DrawingUploadHandler>()
        .AddHandler<ImportReportUploadHandler>()
        // A drawing's pictures and PDFs (annotation PRD D17), the same way.
        .AddHandler<DrawingFileUploadHandler>()
        // A point cloud's tiles, in slabs of 4 MB (field notes PRD D55).
        .AddHandler<PointCloudUploadHandler>());

    // A cell's records, a raster's images and a report's parts are objects of Files' store (#756 M7, PRD D13): RavenDB's
    // attachments, as before, or the folder Mercator:Files:Root names. The model has no file attribute, so Files takes
    // no upload and needs no malware scanner.
    spark.AddFiles(files =>
    {
        if (builder.Configuration["Mercator:Files:Root"] is { Length: > 0 } root)
            files.UseFileSystem(root);
    });
});

// Mercator's services, each with its lifetime in [Register] above the class (Services/): the drawings, reports and
// settings, the live channel and the editing lease (D4, PRD §5.36), the account deletion and "Download my data" (D26,
// PRD §5.27), and Mercator's side of the snapshots below.
builder.Services.AddMercator();
// The starter style drawing (styles PRD D46): its document is seeded once the host has started.
builder.Services.AddHostedService<MercatorStarterSeeder>();
// And the starter code libraries (docs/mercator_surveying_PRD.md D32).
builder.Services.AddHostedService<CodeLibrarySeeder>();
// And the makers of circuit boards (docs/mercator_pcb_quality_PRD.md Q-D21g).
builder.Services.AddHostedService<PcbMakerSeeder>();
// D35, §5.44: named snapshots with restore, from the shared editor-hosting library; the drawing is Mercator's side of it
// (MercatorSnapshots.cs). The endpoints sit under the drawings' route; taking and restoring a snapshot copies a drawing's
// content, so every call is limited as a save is (D29).
builder.Services.AddEditorSnapshots(options =>
{
    options.RoutePrefix = "/api/mercator/drawings";
    options.ConfigureEndpoint = route => route.RequireRateLimiting(MercatorRateLimits.SavePolicy);
});
// The editing lease's clock.
builder.Services.TryAddSingleton(TimeProvider.System);
builder.Services.Configure<MercatorQuotas>(builder.Configuration.GetSection("Mercator:Quotas"));
// The built-in PCB packs, which /packs serves, as the server reads their index (docs/mercator_pcb_PRD.md §5.4 L8).
builder.Services.Configure<MercatorPcbPacks>(packs => packs.Folder = Path.Combine(builder.Environment.ContentRootPath, "packs"));
// The tiles of large scans (annotation PRD D27): where they are kept, when none are made, and the one job at a time.
builder.Services.Configure<MercatorTileOptions>(builder.Configuration.GetSection("Mercator:Tiles"));
builder.Services.AddHostedService<TileWorker>();
// The libraries' 3D models (#876, D29): a mirror on a volume, LibrePCB's and KiCad's standard families' fetched at the first boot, the
// rest on first use. Unset Root: no mirror, and a copy of a part takes the generated body.
builder.Services.Configure<MercatorModelOptions>(builder.Configuration.GetSection("Mercator:Models"));
builder.Services.AddHostedService<ModelMirror>();
builder.Services.AddMercatorRateLimits(builder.Configuration);
builder.Services.AddHealthChecks();

builder.Services.ConfigureApplicationCookie(options => options.Cookie.Name = ".SparkAuth.Mercator");

builder.Services.AddSpaStaticFilesImproved(configuration => configuration.RootPath = "ClientApp/dist/ClientApp/browser");

// Compression and the static files' content types are MercatorStaticFiles', so a test asks the same settings.
// A drawing's content is large JSON (S3): the fastest level keeps the CPU per load low.
MercatorStaticFiles.AddCompression(builder.Services);
builder.Services.AddHsts(options => options.MaxAge = TimeSpan.FromDays(365));

var app = builder.Build();

// Spark's commands (--spark-help lists them): model synchronization, security, and every package's own.
if (await app.RunSparkCommandIfRequestedAsync(args))
    return;

if (!app.Environment.IsDevelopment())
    app.UseHsts();
app.Use((context, next) =>
{
    context.Response.OnStarting(() =>
    {
        var headers = context.Response.Headers;
        headers.XContentTypeOptions = "nosniff";
        headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
        return Task.CompletedTask;
    });
    return next(context);
});
app.UseResponseCompression();

if (builder.Configuration.GetValue("Spark:HttpsRedirection", true))
    app.UseHttpsRedirection();
// The new-drawing template, /templates/new-drawing.dxf (PRD §5.49). The default map has no .dxf, so the static files
// skipped it and the SPA answered its index.html, which the viewer then failed to read as a drawing.
// Stage 4 adds what pdf.js loads from its own folder: its modules (.mjs, text/javascript: a module script with another type
// is refused), its WebAssembly decoders (.wasm), the CJK character maps (.bcmap), the standard fonts (.pfb, .ttf) and the
// colour profiles (.icc). The default map has none of .bcmap, .pfb and .icc, which would answer 404 (or the SPA's index.html).
var spaContentTypes = MercatorStaticFiles.ContentTypes();
MercatorStaticFiles.UsePacks(app, app.Environment.ContentRootPath, spaContentTypes);
app.UseStaticFiles(new StaticFileOptions { ContentTypeProvider = spaContentTypes });
app.UseSpaStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = spaContentTypes,
    OnPrepareResponse = context =>
    {
        if (hashedAsset().IsMatch(context.File.Name))
            context.Context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    },
});

app.UseRouting();
app.UseSpark();

app.UseEndpoints(endpoints =>
{
    endpoints.MapSpark();
    endpoints.MapMercatorEndpoints();
    endpoints.MapEditorSnapshots();
    endpoints.MapHealthChecks("/health").AllowAnonymous();
});

app.UseWhen(
    context => !context.Request.Path.StartsWithSegments("/spark") && !context.Request.Path.StartsWithSegments("/api"),
    appBuilder =>
    {
        appBuilder.UseSpaImproved(spa =>
        {
            spa.Options.SourcePath = "ClientApp";
            if (app.Environment.IsDevelopment())
                spa.UseAngularCliServer(npmScript: "start", cliRegexes: [openBrowserRegex()]);
        });
    });

app.Run();

public partial class Program
{
    [GeneratedRegex(@"Local\:\s+(?<openbrowser>https?\:\/\/(.+))")]
    private static partial Regex openBrowserRegex();

    [GeneratedRegex(@"-[A-Z0-9]{8}\.(js|css|woff2?|ttf|svg|png|jpg|webp)$")]
    private static partial Regex hashedAsset();
}

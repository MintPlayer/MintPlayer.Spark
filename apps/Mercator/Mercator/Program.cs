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

var builder = WebApplication.CreateBuilder(args);

// mercator.mintplayer.com (docs/mercator_PRD.md). Production: Data Protection and forwarded headers come from
// Spark:DataProtection and Spark:ForwardedHeaders in the deployment's environment, never from appsettings.json.
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.UseRavenDb();
    spark.UseContext<MercatorContext>();
    spark.AddActions();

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

    spark.AddMessaging();
    spark.AddMailManager();
    spark.AddHistory();

    // D34: an import is an upload session; batches of cells and head chunks, then one commit (§5.14, §5.15).
    // §5.28: a "didn't open right" report's file arrives the same way, into the report's attachments.
    spark.AddUploadSessions(sessions => sessions
        .AddHandler<DrawingUploadHandler>()
        .AddHandler<ImportReportUploadHandler>());

    // A cell's records, a raster's images and a report's parts are objects of Files' store (#756 M7, PRD D13): RavenDB's
    // attachments, as before, or the folder Mercator:Files:Root names. The model has no file attribute, so Files takes
    // no upload and needs no malware scanner.
    spark.AddFiles(files =>
    {
        if (builder.Configuration["Mercator:Files:Root"] is { Length: > 0 } root)
            files.UseFileSystem(root);
    });
});

// Stored documents that are no persistent objects (#756 M7): a store with a schema creates tables for the model's types
// and for these. RavenDB and InMemory need no declaration.
builder.Services.AddSparkStoredType<Mercator.Entities.DrawingContent>();
builder.Services.AddSparkStoredType<Mercator.Entities.DrawingChunk>();
builder.Services.AddSparkStoredType<Mercator.Entities.DrawingCell>();
builder.Services.AddSparkStoredType<Mercator.Entities.DrawingRaster>();
builder.Services.AddSparkStoredType<Mercator.Entities.DrawingImport>();
builder.Services.AddSparkStoredType<Mercator.Entities.MercatorUserSettings>();

builder.Services.AddScoped<MercatorAccess>();
builder.Services.AddScoped<DrawingService>();
builder.Services.AddScoped<ImportReportService>();
builder.Services.AddScoped<MercatorUserSettingsService>();
// Deleting an account deletes its drawings, and "Download my data" lists them (D26, PRD §5.27).
builder.Services.AddScoped<ISparkAccountDeletionHandler, MercatorAccountDeletionHandler>();
builder.Services.AddScoped<ISparkPersonalDataContributor, MercatorPersonalData>();
builder.Services.AddScoped<ISparkPersonalDataContributor, MercatorReportsPersonalData>();
builder.Services.AddScoped<ISparkPersonalDataContributor, MercatorSettingsPersonalData>();
builder.Services.AddSingleton<DrawingChannels>();
// D35, §5.44: named snapshots with restore, from the shared editor-hosting library; the drawing is Mercator's side of it.
// The endpoints sit under the drawings' route; taking and restoring a snapshot copies a drawing's content, so every
// call is limited as a save is (D29).
builder.Services.AddEditorSnapshots(options =>
{
    options.RoutePrefix = "/api/mercator/drawings";
    options.ConfigureEndpoint = route => route.RequireRateLimiting(MercatorRateLimits.SavePolicy);
});
builder.Services.AddScoped<IEditorSnapshotContent, MercatorSnapshotContent>();
builder.Services.AddScoped<IEditorSnapshotAccess, MercatorSnapshotAccess>();
builder.Services.AddScoped<IEditorSnapshotQuota, MercatorSnapshotQuota>();
// The editing lease (D4, PRD §5.36), in memory beside the live channel.
builder.Services.TryAddSingleton(TimeProvider.System);
builder.Services.AddSingleton<DrawingLeases>();
builder.Services.Configure<MercatorQuotas>(builder.Configuration.GetSection("Mercator:Quotas"));
builder.Services.AddMercatorRateLimits(builder.Configuration);
builder.Services.AddHealthChecks();

builder.Services.ConfigureApplicationCookie(options => options.Cookie.Name = ".SparkAuth.Mercator");

builder.Services.AddSpaStaticFilesImproved(configuration => configuration.RootPath = "ClientApp/dist/ClientApp/browser");

builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
    options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(["image/svg+xml", "application/manifest+json"]);
});
// A drawing's content is large JSON (S3): the fastest level keeps the CPU per load low.
builder.Services.Configure<BrotliCompressionProviderOptions>(options => options.Level = System.IO.Compression.CompressionLevel.Fastest);
builder.Services.Configure<GzipCompressionProviderOptions>(options => options.Level = System.IO.Compression.CompressionLevel.Fastest);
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
app.UseStaticFiles();
// The new-drawing template, /templates/new-drawing.dxf (PRD §5.49). The default map has no .dxf, so the static files
// skipped it and the SPA answered its index.html, which the viewer then failed to read as a drawing.
var spaContentTypes = new FileExtensionContentTypeProvider();
spaContentTypes.Mappings[".dxf"] = "image/vnd.dxf";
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

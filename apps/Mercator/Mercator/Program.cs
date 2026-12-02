using System.Text.RegularExpressions;
using Mercator;
using Mercator.Endpoints;
using Mercator.Services;
using Microsoft.AspNetCore.ResponseCompression;
using MintPlayer.AspNetCore.SpaServices.Extensions;
using MintPlayer.Spark;
using MintPlayer.Spark.Commands;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.History;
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

    // Spark's per-IP budget, also over the editor's API. Assigning replaces the defaults, so they are listed.
    spark.AddRateLimiter(rateLimiter => rateLimiter.PathPrefixes = ["/spark", "/connect", "/api/mercator"]);

    spark.AddMessaging();
    spark.AddMailManager();
    spark.AddHistory();
});

builder.Services.AddScoped<MercatorAccess>();
builder.Services.AddScoped<DrawingService>();
builder.Services.AddSingleton<DrawingChannels>();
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
// An import arrives gzip'd (D13, D32). The middleware holds the decompressed body to the endpoint's size limit, so a
// small gzip cannot unpack into more than MercatorQuotas.MaxImportBytes.
builder.Services.AddRequestDecompression();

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
app.UseSpaStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = context =>
    {
        if (hashedAsset().IsMatch(context.File.Name))
            context.Context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    },
});

app.UseRouting();
// After routing, so it reads the endpoint's size limit.
app.UseRequestDecompression();
app.UseSpark();

app.UseEndpoints(endpoints =>
{
    endpoints.MapSpark();
    endpoints.MapMercatorEndpoints();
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

using System.Text.RegularExpressions;
using Mintbeats;
using Mintbeats.Endpoints;
using Mintbeats.Entities;
using Mintbeats.Security;
using Mintbeats.Services;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.AspNetCore.SpaServices.Extensions;
using MintPlayer.Spark;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Commands;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.History;
using MintPlayer.Spark.Legal;
using MintPlayer.Spark.MailManager;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Moderation;

var builder = WebApplication.CreateBuilder(args);

// mintbeats.mintplayer.com (docs/mintbeats_PRD.md). Production: Data Protection and forwarded headers come from
// Spark:DataProtection and Spark:ForwardedHeaders in the deployment's environment, never from appsettings.json.
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.UseRavenDb();
    spark.UseContext<MintbeatsContext>();
    spark.AddActions();
    spark.AddAccessRules();

    // Open sign-up, with the same account set-up as Mercator.
    spark.AddAuthentication<SparkUser>(auth =>
    {
        auth.LocalCredentials = SparkLocalCredentials.Full;
        auth.Passkeys = SparkPasskeys.Enabled;
        auth.PasskeyServerDomain = builder.Configuration["Mintbeats:PasskeyServerDomain"];
        auth.AuthenticatorIssuer = "Mintbeats";
    });
    // Google, Microsoft, GitHub, … from Spark:Auth:Providers; the secrets are in user secrets or the .env.
    spark.AddExternalProviders(builder.Configuration);

    // Spark's per-IP budget, also over the editor's API and the anonymous play page.
    spark.AddRateLimiter(MintbeatsRateLimits.ConfigureSparkLimiter);

    // Who operates Mintbeats, for /privacy, /terms and /about (D54): Spark:Legal, from the server's .env.
    spark.AddLegal();

    // Invitations to a song go by mail.
    spark.AddMessaging();
    spark.AddMailManager();
    // CreatedBy/ModifiedBy on a song: CreatedBy is its owner.
    spark.AddHistory();
    // The classes in Migrations/, once each, at startup.
    spark.AddMigrations();
    // The news of an open song (Services/SongLeaseService.cs, SongChannel).
    spark.AddLiveChannels();

    // The gallery: likes are Moderation's votes, and reports, removal with a reason and appeal are its too (D33). Its door is
    // GalleryMembership: closed unless Mintbeats:Gallery:Enabled is true (D43).
    spark.AddModeration<SparkUser>();
    spark.AddGroupMembershipProvider<GalleryMembership>();

    // D31: a link with which others play a song. The attributes are all a link shows through Spark's own share endpoint;
    // the content comes from /api/play. The link opens the app's play page instead of the generic one.
    spark.AddShareLinks(o =>
    {
        o.LinkPath = "/play";
        o.Share<Song>(attributes: ["Title", "Composer", "Arranger", "OriginSource", "OriginUrl", "OriginLicence"]);
    });
});

// Mintbeats's services, each with its lifetime in [Register] above the class (Services/).
builder.Services.AddMintbeats();
// The clock of the leases and the news.
builder.Services.TryAddSingleton(TimeProvider.System);
builder.Services.Configure<MintbeatsQuotas>(builder.Configuration.GetSection("Mintbeats:Quotas"));
builder.Services.AddMintbeatsRateLimits(builder.Configuration);
builder.Services.AddHealthChecks();
// Recordings that no song has any more leave the disk (D57).
builder.Services.AddHostedService<AudioSweepWorker>();

builder.Services.ConfigureApplicationCookie(options => options.Cookie.Name = ".SparkAuth.Mintbeats");

builder.Services.AddSpaStaticFilesImproved(configuration => configuration.RootPath = "ClientApp/dist/ClientApp/browser");
MintbeatsStaticFiles.AddCompression(builder.Services);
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
        // ⚠️ Deliberately no microphone=() here: recording (stage 4) needs the microphone. Do not copy Mercator's or
        // MintPlayer's header (docs/mintbeats_PRD.md §3.1).
        headers["Permissions-Policy"] = "camera=(), geolocation=(), payment=(), usb=()";
        return Task.CompletedTask;
    });
    return next(context);
});
app.UseResponseCompression();

if (builder.Configuration.GetValue("Spark:HttpsRedirection", true))
    app.UseHttpsRedirection();

// The instrument bank (D23): files a volume provides, outside the ClientApp and outside git.
MintbeatsStaticFiles.UseBank(app, builder.Configuration["Mintbeats:Bank:Root"]);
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
app.UseSpark();

app.UseEndpoints(endpoints =>
{
    endpoints.MapSpark();
    endpoints.MapMintbeatsEndpoints();
    endpoints.MapHealthChecks("/health").AllowAnonymous();
});

app.UseWhen(
    context => !context.Request.Path.StartsWithSegments("/spark")
        && !context.Request.Path.StartsWithSegments("/api")
        // A missing instrument file is a 404, never the SPA's index.html.
        && !context.Request.Path.StartsWithSegments(MintbeatsStaticFiles.BankPath),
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

using System.Text.RegularExpressions;
using MintPlayer.AspNetCore.SpaServices.Extensions;
using MintPlayer.Spark;
using MintPlayer.Spark.Authorization.Configuration;
using MintPlayer.Spark.Authorization.Extensions;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Commands;
using MintPlayer.Spark.MailManager;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Replication;
using Readings;

var builder = WebApplication.CreateBuilder(args);

// The #756 replication demo (D11): author readings, on PostgreSQL, with a copy of the SQL demo's authors.
builder.Services.AddSpark(builder.Configuration, spark =>
{
    // The store: PostgreSQL 17 or later, from ConnectionStrings:Spark. At startup Spark applies the framework schema,
    // then the app's migrations (Migrations/PostgreSql, written by --spark-synchronize-model), then the data migrations.
    spark.UsePostgreSql();

    spark.UseContext<ReadingsContext>();
    spark.AddAccessRules();
    // Generated: runs the data migrations referenced packages ship (Authorization's) once at startup.
    spark.AddMigrations();

    // Password accounts, stored as rows: an account must confirm its email before it can sign in.
    spark.AddAuthentication<SparkUser>(auth =>
    {
        auth.LocalCredentials = SparkLocalCredentials.Full;
        auth.RequireConfirmedEmail = true;
    });

    // Mail is queued through Messaging and written as .eml files into Spark:Mail:PickupFolder: the demo sends nothing.
    spark.AddMessaging();
    spark.AddMailManager();

    // The copy of the SQL demo's authors (Replicated/Author.cs). The SQL demo feeds it over HTTP and decides on every
    // change made here. The registry, where both modules meet, is a PostgreSQL database (ConnectionStrings:SparkModules);
    // everything else is the Spark:Replication section.
    spark.AddReplication(opt =>
    {
        opt.AssembliesToScan = [typeof(Readings.Replicated.Author).Assembly];
        opt.UseRegistry(registry => registry.UsePostgreSql(pg => pg.ConnectionString = builder.Configuration.GetConnectionString("SparkModules")));
    });
});

builder.Services.ConfigureApplicationCookie(options =>
{
    options.Cookie.Name = ".SparkAuth.Readings";
});

builder.Services.AddSpaStaticFilesImproved(configuration =>
{
    configuration.RootPath = "ClientApp/dist/ClientApp/browser";
});

var app = builder.Build();

// Spark's commands (--spark-help lists them): --spark-synchronize-model writes the model JSON and, for a model change,
// the EF migration; --spark-migrate and --spark-migration-script apply or script the schema.
if (await app.RunSparkCommandIfRequestedAsync(args))
    return;

if (builder.Configuration.GetValue("Spark:HttpsRedirection", true))
    app.UseHttpsRedirection();
app.UseStaticFiles();
app.UseSpaStaticFilesImproved();

app.UseRouting();
app.UseSpark();

app.UseEndpoints(endpoints =>
{
    endpoints.MapSpark();
});

app.UseWhen(
    context => !context.Request.Path.StartsWithSegments("/spark"),
    appBuilder =>
    {
        appBuilder.UseSpaImproved(spa =>
        {
            spa.Options.SourcePath = "ClientApp";

            if (app.Environment.IsDevelopment())
            {
                spa.UseAngularCliServer(npmScript: "start", cliRegexes: [openBrowserRegex()]);
            }
        });
    });

app.Run();

partial class Program
{
    [GeneratedRegex(@"Local\:\s+(?<openbrowser>https?\:\/\/(.+))")]
    private static partial Regex openBrowserRegex();
}

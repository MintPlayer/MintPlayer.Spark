using MintPlayer.Spark.AllFeatures.SourceGenerators.Models;
using MintPlayer.SourceGenerators.Tools;
using System.CodeDom.Compiler;

namespace MintPlayer.Spark.AllFeatures.SourceGenerators.Generators;

public class SparkFullProducer : Producer
{
    private readonly IEnumerable<SparkFullDiscoveredType> discoveries;
    private readonly SparkFullFeatureFlags flags;

    public SparkFullProducer(
        IEnumerable<SparkFullDiscoveredType> discoveries,
        SparkFullFeatureFlags flags,
        string rootNamespace)
        : base(rootNamespace, "SparkFullRegistrations.g.cs")
    {
        this.discoveries = discoveries;
        this.flags = flags;
    }

    protected override void ProduceSource(IndentedTextWriter writer, CancellationToken cancellationToken)
    {
        if (!flags.HasSpark)
            return;

        var discoveryList = discoveries.ToList();

        // Find the SparkContext subclass (required)
        var contextType = discoveryList.FirstOrDefault(d => d.Kind == "Context")?.TypeName;
        if (contextType == null)
            return;

        // Find the SparkUser subclass, or fall back to SparkUser, but only when the Authorization
        // package is referenced: SparkUser alone also resolves through Authorization.Abstractions (#388).
        var userType = flags.HasAuthorization
            ? discoveryList.FirstOrDefault(d => d.Kind == "User")?.TypeName ?? "global::MintPlayer.Spark.Authorization.Identity.SparkUser"
            : null;

        var hasActions = discoveryList.Any(d => d.Kind == "Actions");
        var hasCustomActions = discoveryList.Any(d => d.Kind == "CustomAction");
        var hasRecipients = discoveryList.Any(d => d.Kind == "Recipient");
        var hasCron = discoveryList.Any(d => d.Kind == "CronJob");
        var hasMigrations = discoveryList.Any(d => d.Kind == "Migration") || flags.HasReferencedMigrations;
        var hasInterceptors = discoveryList.Any(d => d.Kind == "Interceptor");
        var hasEntityRedirects = discoveryList.Any(d => d.Kind == "EntityRedirect");
        var hasLiveChannels = discoveryList.Any(d => d.Kind == "LiveChannel");
        var hasAccessRules = discoveryList.Any(d => d.Kind == "AccessRules");

        writer.WriteLine(Header);
        writer.WriteLine();
        writer.WriteLine("#nullable enable");
        writer.WriteLine();

        using (writer.OpenBlock($"namespace {RootNamespace}"))
        {
            using (writer.OpenBlock("internal static class SparkFullBuilderExtensions"))
            {
                WriteAddSparkFull(writer, contextType, userType, hasActions, hasCustomActions, hasRecipients, hasCron, hasMigrations, hasInterceptors, hasEntityRedirects, hasLiveChannels, hasAccessRules);
                writer.WriteLine();
                WriteUseSparkFull(writer);
                writer.WriteLine();
                WriteMapSparkFull(writer);
            }
        }
    }

    private void WriteAddSparkFull(
        IndentedTextWriter writer,
        string contextType,
        string? userType,
        bool hasActions,
        bool hasCustomActions,
        bool hasRecipients,
        bool hasCron,
        bool hasMigrations,
        bool hasInterceptors,
        bool hasEntityRedirects,
        bool hasLiveChannels,
        bool hasAccessRules)
    {
        writer.WriteLine("/// <summary>");
        writer.WriteLine("/// Registers all Spark services, modules, and discovered actions/recipients.");
        writer.WriteLine("/// </summary>");
        using (writer.OpenBlock("public static global::Microsoft.Extensions.DependencyInjection.IServiceCollection AddSparkFull(this global::Microsoft.Extensions.DependencyInjection.IServiceCollection services, global::Microsoft.Extensions.Configuration.IConfiguration configuration, global::System.Action<global::MintPlayer.Spark.AllFeatures.SparkFullOptions>? configure = null)"))
        {
            writer.WriteLine("var options = new global::MintPlayer.Spark.AllFeatures.SparkFullOptions();");
            writer.WriteLine("configure?.Invoke(options);");
            writer.WriteLine();

            using (writer.OpenBlock("global::MintPlayer.Spark.SparkExtensions.AddSpark(services, configuration, spark =>"))
            {
                // The store: options.Store picks one (#536: the bundled features run on any store); RavenDB otherwise.
                using (writer.OpenBlock("if (options.Store != null)"))
                    writer.WriteLine("options.Store(spark);");
                using (writer.OpenBlock("else"))
                    writer.WriteLine("global::MintPlayer.Spark.SparkRavenDbExtensions.UseRavenDb(spark);");
                writer.WriteLine($"global::MintPlayer.Spark.SparkExtensions.UseContext<{contextType}>(spark);");

                // These registration extensions are generated into {RootNamespace} by the other
                // Spark generators. Call them fully-qualified (not as extension methods) so the
                // emitted code can't collide with extension methods the developer writes themselves.
                if (hasActions)
                    writer.WriteLine($"global::{RootNamespace}.SparkActionsBuilderExtensions.AddActions(spark);");
                if (hasCustomActions)
                    writer.WriteLine($"global::{RootNamespace}.SparkCustomActionsBuilderExtensions.AddCustomActions(spark);");
                if (hasRecipients)
                    writer.WriteLine($"global::{RootNamespace}.SparkRecipientsBuilderExtensions.AddRecipients(spark);");

                if (hasCron)
                    writer.WriteLine($"global::{RootNamespace}.SparkCronJobsBuilderExtensions.AddCronJobs(spark);");

                if (hasMigrations)
                    writer.WriteLine($"global::{RootNamespace}.SparkMigrationsBuilderExtensions.AddMigrations(spark);");

                if (hasInterceptors)
                    writer.WriteLine($"global::{RootNamespace}.SparkInterceptorsBuilderExtensions.AddInterceptors(spark);");

                if (hasEntityRedirects)
                    writer.WriteLine($"global::{RootNamespace}.SparkEntityRedirectsBuilderExtensions.AddEntityRedirects(spark);");

                if (hasLiveChannels)
                    writer.WriteLine($"global::{RootNamespace}.SparkLiveChannelsBuilderExtensions.AddLiveChannels(spark);");

                if (hasAccessRules)
                    writer.WriteLine($"global::{RootNamespace}.SparkAccessRulesBuilderExtensions.AddAccessRules(spark);");

                if (userType != null)
                {
                    writer.WriteLine($"global::MintPlayer.Spark.Authorization.Extensions.SparkBuilderAuthorizationExtensions.AddAuthentication<{userType}>(spark, options.Authentication, options.Identity);");
                    // #490 Q4b: providers are ISparkBuilder extensions that need AddAuthentication first.
                    writer.WriteLine("options.ExternalProviders?.Invoke(spark);");
                }

                if (flags.HasMessaging)
                    writer.WriteLine("global::MintPlayer.Spark.Messaging.SparkBuilderMessagingExtensions.AddMessaging(spark, options.Messaging);");

                if (flags.HasReplication)
                {
                    using (writer.OpenBlock("if (options.Replication != null)"))
                    {
                        writer.WriteLine("global::MintPlayer.Spark.Replication.SparkBuilderReplicationExtensions.AddReplication(spark, options.Replication);");
                    }
                }

                // Rate limiter is opt-in per security audit finding L-3 — framework stays
                // out of rate-limiting policy; apps enable it via options.RateLimiter.
                using (writer.OpenBlock("if (options.RateLimiter != null)"))
                {
                    writer.WriteLine("global::MintPlayer.Spark.Extensions.SparkBuilderRateLimiterExtensions.AddRateLimiter(spark, options.RateLimiter);");
                }

                // Last, so an app can add to — or override — anything the bundle wired above.
                writer.WriteLine("options.Configure?.Invoke(spark);");
            }
            writer.WriteLine(");");
            writer.WriteLine("return services;");
        }
    }

    private void WriteUseSparkFull(IndentedTextWriter writer)
    {
        writer.WriteLine("/// <summary>");
        writer.WriteLine("/// Configures Spark middleware.");
        writer.WriteLine("/// </summary>");
        writer.WriteLine("/// <remarks>");
        writer.WriteLine("/// Model synchronization is no longer mounted here — it is a build step, not middleware.");
        writer.WriteLine("/// Call <c>app.RunSparkCommandIfRequestedAsync(args)</c> right after <c>builder.Build()</c>.");
        writer.WriteLine("/// </remarks>");
        using (writer.OpenBlock("public static global::Microsoft.AspNetCore.Builder.IApplicationBuilder UseSparkFull(this global::Microsoft.AspNetCore.Builder.IApplicationBuilder app)"))
        {
            writer.WriteLine("global::MintPlayer.Spark.SparkExtensions.UseSpark(app);");
            writer.WriteLine("return app;");
        }
    }

    private static void WriteMapSparkFull(IndentedTextWriter writer)
    {
        writer.WriteLine("/// <summary>");
        writer.WriteLine("/// Maps all Spark endpoints.");
        writer.WriteLine("/// </summary>");
        using (writer.OpenBlock("public static global::Microsoft.AspNetCore.Routing.IEndpointRouteBuilder MapSparkFull(this global::Microsoft.AspNetCore.Routing.IEndpointRouteBuilder endpoints)"))
        {
            writer.WriteLine("global::MintPlayer.Spark.SparkExtensions.MapSpark(endpoints);");
            writer.WriteLine("return endpoints;");
        }
    }
}

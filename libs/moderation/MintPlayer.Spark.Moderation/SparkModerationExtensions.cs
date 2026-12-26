using MintPlayer.Spark.Abstractions.Commands;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Cron;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.Moderation.Endpoints;
using MintPlayer.Spark.Moderation.Jobs;
using MintPlayer.Spark.Moderation.Services;

namespace MintPlayer.Spark.Moderation;

/// <summary>Registration for moderation.</summary>
public static class SparkModerationExtensions
{
    /// <summary>
    /// Adds moderation for every <see cref="IModeratable"/> entity: votes and the reputation ledger,
    /// privileges as <c>security.json</c> groups, the ten fraud defences, flags and the review queue,
    /// locks, suspensions, the audit log, the account-deletion handler and <c>/spark/moderation/*</c>.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Configuration is <c>Spark:Moderation</c>. When the builder's configuration is a
    /// <see cref="IConfigurationBuilder"/> (a <c>WebApplicationBuilder</c>'s is), <c>App_Data/moderation.json</c>
    /// is added as its lowest-precedence source; otherwise call
    /// <see cref="SparkModerationConfigurationExtensions.AddSparkModerationFile"/> yourself.
    /// <paramref name="configure"/> sets code defaults, which configuration then overrides (D14).
    /// </para>
    /// <para>
    /// Grant the rights in <c>security.json</c> (<see cref="ModerationRights"/>); run the app with
    /// <c>--spark-init-moderation</c> for the list. Startup is refused when the layered configuration
    /// does not validate against <c>security.json</c>.
    /// </para>
    /// </remarks>
    [global::MintPlayer.Spark.Abstractions.Storage.SparkRequiresStore("Spark.Moderation")]
    public static ISparkBuilder AddModeration<TUser>(this ISparkBuilder builder, Action<SparkModerationOptions>? configure = null)
        where TUser : SparkUser
    {
        // Any store (#536 M7e): votes, the ledger and reviews go through ISparkStore, and every read is one of
        // the SparkViews in Indexes/ (D42, D43).
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoreRequirementExtensions.RequireStore(builder, "Spark.Moderation");

        if (builder.Configuration is IConfigurationBuilder configurationBuilder)
            configurationBuilder.AddSparkModerationFile();

        var services = builder.Services;
        AddStoredTypes(services);
        global::MintPlayer.Spark.Abstractions.Commands.SparkCommandServiceCollectionExtensions.AddSparkCommand<SparkModerationInitCommand>(
            services, SparkModerationInitExtensions.InitFlag,
            "Prints the security.json rights the configured moderation privileges and moderators need; writes nothing.");
        var optionsBuilder = services.AddOptions<SparkModerationOptions>();
        if (configure is not null)
            optionsBuilder.Configure(configure);
        // After the code defaults: configuration wins (D14).
        optionsBuilder.BindConfiguration(SparkModerationConfigurationExtensions.SectionName);
        // A privilege's slot resolves through security.json's bindings (grill Q6); a problem is kept for
        // the startup check, which refuses startup with every one of them.
        optionsBuilder.PostConfigure<MintPlayer.Spark.Abstractions.Authorization.ISecurityConfigurationLoader>(
            (options, security) => ModerationStartupCheck.ResolveGroups(options, security.GetConfiguration()));

        services.TryAddSingleton(TimeProvider.System);
        services.AddHttpContextAccessor();
        // [Register] on each class, all TryAdd: the targets, user state, reputation ledger, audit, IP hasher, fraud
        // detector, review, ISparkModeration and ISparkModerationJobs. The account hooks (deletion, personal data) and,
        // for documents written on the caller's behalf that are not PO saves (contributions M5, M5b), the satellite
        // write guard and audit sink are TryAddEnumerable.
        services.AddSparkModerationServices();
        services.TryAddScoped<IModerationAccounts, IdentityModerationAccounts<TUser>>();

        builder.AddGroupMembershipProvider<ModerationPrivilegeProvider>();
        builder.AddInterceptor<ModerationInterceptor>();
        // Durable (#482, D17): needs spark.AddMessaging(), refused at startup without it.
        builder.AddInterceptor<ModerationVoteReversal>();
        // Delivers removals, appeals and notices to IModerationDecisionHandler, durably.
        builder.AddInterceptor<ModerationDecisionDelivery>();
        builder.AddIndexesFrom(typeof(SparkModerationExtensions).Assembly);

        // Schedules are read at registration (the Cron registry needs them now): code, then configuration.
        var registrationTime = new SparkModerationOptions();
        configure?.Invoke(registrationTime);
        builder.Configuration?.GetSection(SparkModerationConfigurationExtensions.SectionName + ":Jobs").Bind(registrationTime.Jobs);
        var jobs = registrationTime.Jobs;
        builder.AddCron(cron => cron
            .AddJob<ModerationCreditingJob>(jobs.CreditingSchedule, "Moderation.Crediting")
            .AddJob<ModerationFraudDetectorJob>(jobs.DetectorSchedule, "Moderation.FraudDetector"));

        builder.Services.AddSparkCheck("moderation (Spark:Moderation, moderation.json)", ModerationStartupCheck.Problems);
        builder.Registry.AddMiddleware(app => ModerationStartupCheck.LogPrivileges(app.ApplicationServices));
        // Daily counters and IP observations carry @expires. Declared here rather than left to Messaging,
        // which happened to enable expiration too: nothing said this library relied on it.
        builder.Registry.RequireDocumentExpiration("Moderation");
        // The per-library method the Endpoints generator emits for this assembly (AssemblyInfo.cs).
        builder.Registry.AddEndpoints(endpoints => endpoints.MapSparkModerationEndpoints());
        return builder;
    }

    /// <summary>Moderation's documents, so a relational store has their tables (D18) and their collections are known everywhere.</summary>
    private static void AddStoredTypes(IServiceCollection services)
    {
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationVote>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ReputationEvent>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationTally>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationCounter>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationProfile>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ReputationSummary>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationFlag>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ReviewCase>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationLock>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationSuspension>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationAuditEntry>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationIpObservation>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationIpKey>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationRemoval>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Documents.ModerationNotice>(services);
    }
}

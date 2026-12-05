using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Storage.InMemory;
using Raven.Client.Documents;

namespace MintPlayer.Spark.Tests.Storage;

/// <summary>
/// #756 A7: a host that boots an application's own <c>Program</c> (a route snapshot, an app's endpoint tests) chooses the
/// store the application runs on, while the application keeps naming its store in one line.
/// </summary>
public class SparkStoreOverrideTests
{
    private static bool Registers<T>(IServiceCollection services) => services.Any(d => d.ServiceType == typeof(T));

    [Fact]
    public void Inside_an_override_the_hosts_store_replaces_the_applications_own()
    {
        var services = new ServiceCollection();
        using (SparkStoreOverride.Use(spark => spark.UseInMemory()))
            services.AddSpark(spark => spark.UseRavenDb());

        Registers<InMemoryDatabase>(services).Should().BeTrue("the host's choice is registered");
        Registers<IDocumentStore>(services).Should().BeFalse("the application's own UseRavenDb() registers nothing");
    }

    [Fact]
    public void Without_an_override_the_application_registers_its_store()
    {
        var services = new ServiceCollection();
        services.AddSpark(spark => spark.UseRavenDb());

        Registers<IDocumentStore>(services).Should().BeTrue();
        Registers<InMemoryDatabase>(services).Should().BeFalse();
    }

    /// <summary>
    /// Replication's registry is a store of its own, configured through a builder of its own
    /// (<c>UseRegistry(registry =&gt; registry.UseRavenDb(...))</c>). The override replaces the application's store only,
    /// so HR and Fleet boot under it with their registry.
    /// </summary>
    [Fact]
    public void A_second_builder_such_as_the_replication_registry_keeps_its_store()
    {
        var registry = new ServiceCollection();
        var services = new ServiceCollection();
        using (SparkStoreOverride.Use(spark => spark.UseInMemory()))
            services.AddSpark(spark =>
            {
                spark.UseRavenDb();
                new OtherBuilder(registry).UseRavenDb();
            });

        Registers<IDocumentStore>(services).Should().BeFalse("the application's own line registers nothing");
        Registers<IDocumentStore>(registry).Should().BeTrue("the registry's store is not the application's");
    }

    private sealed class OtherBuilder(IServiceCollection services) : ISparkBuilder
    {
        public IServiceCollection Services { get; } = services;
        public Microsoft.Extensions.Configuration.IConfiguration? Configuration => null;
        public SparkModuleRegistry Registry { get; } = new();
    }

    /// <summary>
    /// <c>SparkAppRouteHost</c> refuses a boot with more than one <see cref="ISparkStore"/>: two store lines register two,
    /// so an application line that still registered under an override is seen rather than reaching a local server.
    /// </summary>
    [Fact]
    public void Two_store_lines_register_two_stores_and_under_an_override_one()
    {
        var both = new ServiceCollection();
        both.AddSpark(spark => spark.UseRavenDb().UseInMemory());
        var overridden = new ServiceCollection();
        using (SparkStoreOverride.Use(spark => spark.UseInMemory()))
            overridden.AddSpark(spark => spark.UseRavenDb().UseInMemory());

        both.Count(d => d.ServiceType == typeof(ISparkStore)).Should().Be(2);
        overridden.Count(d => d.ServiceType == typeof(ISparkStore)).Should().Be(1);
    }

    /// <summary>
    /// <c>WebApplicationFactory</c> runs the application's <c>Program</c> on a thread of its own, so the choice has to
    /// reach it; and it ends with its scope, so a host booted afterwards is the application's own again.
    /// </summary>
    [Fact]
    public void The_choice_reaches_a_program_on_another_thread_and_ends_with_its_scope()
    {
        var inside = new ServiceCollection();
        using (SparkStoreOverride.Use(spark => spark.UseInMemory()))
        {
            var program = new Thread(() => inside.AddSpark(spark => spark.UseRavenDb()));
            program.Start();
            program.Join();
        }
        var after = new ServiceCollection();
        after.AddSpark(spark => spark.UseRavenDb());

        Registers<IDocumentStore>(inside).Should().BeFalse();
        Registers<InMemoryDatabase>(inside).Should().BeTrue();
        Registers<IDocumentStore>(after).Should().BeTrue("the scope has ended");
    }
}

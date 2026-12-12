using MintPlayer.Spark.Apps.Migrations;
using MintPlayer.Spark.Apps.Models;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Apps;

/// <summary>
/// #777: an owner registry's id is its collection's (<c>webhookownerregistries/</c>), which a relational store requires.
/// The RavenDB migration moves the registries stored under the old <c>webhookowners/</c>, and merges one into a registry
/// that exists under the new id already.
/// </summary>
public class WebhookOwnerRegistryMigrationTests : RavenSparkTestDriver
{
    private static WebhookOwnerRegistry Registry(string endpoint, string app, string installation) => new()
    {
        OwnerKind = "user",
        OwnerKey = "sparkusers/ann",
        EndpointIds = [endpoint],
        AppIds = [app],
        InstallationIds = [installation],
    };

    [Fact]
    public async Task Each_registry_moves_under_its_collection_and_one_moved_already_takes_the_old_ones_destinations()
    {
        using (var seed = Store.OpenAsyncSession())
        {
            await seed.StoreAsync(Registry("webhookendpoints/1", "sparkapps/1", "appinstallations/1"), "webhookowners/t1");
            await seed.StoreAsync(Registry("webhookendpoints/2", "sparkapps/2", "appinstallations/2"), "webhookowners/t2");
            await seed.StoreAsync(Registry("webhookendpoints/3", "sparkapps/3", "appinstallations/3"), "webhookownerregistries/t2");
            await seed.SaveChangesAsync();
        }

        var migration = () => new M_202612062000_WebhookOwnerRegistriesUnderTheirCollection(raven: Store, store: SparkStore).UpAsync(CancellationToken.None);
        await migration();

        using (var session = Store.OpenAsyncSession())
        {
            (await session.Advanced.ExistsAsync("webhookowners/t1")).Should().BeFalse();
            (await session.Advanced.ExistsAsync("webhookowners/t2")).Should().BeFalse();

            var moved = await session.LoadAsync<WebhookOwnerRegistry>("webhookownerregistries/t1");
            moved.Id.Value.Should().Be("webhookownerregistries/t1");
            moved.OwnerKind.Should().Be("user");
            moved.OwnerKey.Should().Be("sparkusers/ann");
            moved.EndpointIds.Should().Equal("webhookendpoints/1");
            moved.AppIds.Should().Equal("sparkapps/1");
            moved.InstallationIds.Should().Equal("appinstallations/1");

            var merged = await session.LoadAsync<WebhookOwnerRegistry>("webhookownerregistries/t2");
            merged.EndpointIds.Should().Equal("webhookendpoints/3", "webhookendpoints/2");
            merged.AppIds.Should().Equal("sparkapps/3", "sparkapps/2");
            merged.InstallationIds.Should().Equal("appinstallations/3", "appinstallations/2");
        }

        await migration.Should().NotThrowAsync("a second run finds no old id left");
    }
}

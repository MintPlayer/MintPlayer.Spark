using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Apps.Models;
using MintPlayer.Spark.Migrations;
using Raven.Client.Documents;

namespace MintPlayer.Spark.Apps.Migrations;

/// <summary>
/// Moves every owner registry from <c>webhookowners/{token}</c> to <c>webhookownerregistries/{token}</c>
/// (<see cref="WebhookOwnerRegistry.IdPrefix"/>, #777).
/// <para>
/// A relational store keys a type's ids under its collection's name (#536 D7), and refused the old ids: on SQL Server and
/// PostgreSQL no webhook could be created. The id is the collection's now, on every store.
/// </para>
/// <para>
/// RavenDB only: no other store could hold the old ids. Idempotent: a registry that exists under the new id already takes
/// the old one's endpoints, Apps and installations, and a second run finds no old id left.
/// </para>
/// </summary>
public partial class M_202612062000_WebhookOwnerRegistriesUnderTheirCollection : ISparkMigration
{
    public static long Version => 202612062000;
    public static string? Description => "Apps: owner registries move from webhookowners/ to webhookownerregistries/";

    private const string LegacyPrefix = "webhookowners/";
    // A RavenDB session allows 30 requests; two batch loads and one save per chunk.
    private const int Chunk = 100;

    [Inject] private readonly IDocumentStore? raven;
    [Inject] private readonly ISparkStore store;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null || store.ProviderName != SparkStoreProviders.RavenDb)
            return;

        var legacy = new List<string>();
        using (var session = raven.OpenAsyncSession())
        {
            // By id prefix: no index, nothing to wait for, nothing stale.
            await using var stream = await session.Advanced.StreamAsync<WebhookOwnerRegistry>(LegacyPrefix, token: cancellationToken);
            while (await stream.MoveNextAsync())
                legacy.Add(stream.Current.Id);
        }

        foreach (var chunk in legacy.Chunk(Chunk))
        {
            using var session = raven.OpenAsyncSession();
            var targets = chunk.ToDictionary(id => id, id => WebhookOwnerRegistry.IdPrefix + id[LegacyPrefix.Length..]);
            var old = await session.LoadAsync<WebhookOwnerRegistry>(chunk, cancellationToken);
            var moved = await session.LoadAsync<WebhookOwnerRegistry>(targets.Values, cancellationToken);
            foreach (var id in chunk)
            {
                if (old.GetValueOrDefault(id) is not { } registry)
                    continue;
                var target = targets[id];
                if (moved.GetValueOrDefault(target) is { } existing)
                {
                    existing.EndpointIds = [.. existing.EndpointIds.Union(registry.EndpointIds)];
                    existing.AppIds = [.. existing.AppIds.Union(registry.AppIds)];
                    existing.InstallationIds = [.. existing.InstallationIds.Union(registry.InstallationIds)];
                }
                else
                {
                    await session.StoreAsync(new WebhookOwnerRegistry
                    {
                        Id = Id<WebhookOwnerRegistry>.FromTrusted(target),
                        OwnerKind = registry.OwnerKind,
                        OwnerKey = registry.OwnerKey,
                        EndpointIds = [.. registry.EndpointIds],
                        AppIds = [.. registry.AppIds],
                        InstallationIds = [.. registry.InstallationIds],
                    }, target, cancellationToken);
                }
                session.Delete(registry);
            }
            await session.SaveChangesAsync(cancellationToken);
        }
    }
}

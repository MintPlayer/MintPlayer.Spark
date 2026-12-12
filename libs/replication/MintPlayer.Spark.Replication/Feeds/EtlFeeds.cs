using System.Net.Http;
using System.Text.Json;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Registry;
using Raven.Client.Documents;
using Raven.Client.Documents.Conventions;
using Raven.Client.Documents.Operations.ConnectionStrings;
using Raven.Client.Documents.Operations.ETL;
using Raven.Client.Documents.Operations.OngoingTasks;
using Raven.Client.Http;
using Raven.Client.ServerWide.Operations;
using Sparrow.Json;
using MintPlayer.SourceGenerators.Attributes;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Replication.Feeds;

/// <summary>
/// The RavenDB ETL side of an owner (D13): whether its server may run ETL, and one ETL task per consumer, named
/// <c>spark-etl-{consumer}</c>, with one transformation per collection the consumer copies. Only an owner on RavenDB has
/// one; every other owner feeds its consumers over HTTP.
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed class EtlFeeds
{
    internal const string TaskPrefix = "spark-etl-";

    private readonly IDocumentStore? store;
    private readonly ILogger<EtlFeeds> logger;
    private bool? licensed;

    public EtlFeeds(IServiceProvider services, ILogger<EtlFeeds> logger)
    {
        // Optional: a module on another store has no IDocumentStore, and then no ETL.
        store = services.GetService<IDocumentStore>();
        this.logger = logger;
    }

    /// <summary>The owner's RavenDB urls and database, for the registry; null on another store.</summary>
    public (string[] Urls, string Database)? Location => store is null ? null : (store.Urls, store.Database);

    /// <summary>Whether this owner may feed RavenDB consumers through ETL: RavenDB, and a licence with <c>HasRavenEtl</c> (R1).</summary>
    public async Task<bool> IsAvailableAsync(CancellationToken cancellationToken)
    {
        if (store is null)
            return false;
        if (licensed is { } known)
            return known;
        try
        {
            licensed = await store.Maintenance.Server.SendAsync(new GetEtlLicenceOperation(), cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Could not read the RavenDB licence; feeding consumers over HTTP");
            return false;
        }
        return licensed.Value;
    }

    /// <summary>Creates or updates the ETL task to <paramref name="consumer"/>. Throws when the server refuses it.</summary>
    public async Task DeployAsync(RegisteredModule consumer, IReadOnlyList<RegisteredFeed> feeds, CancellationToken cancellationToken)
    {
        var documentStore = store ?? throw new InvalidOperationException("ETL needs an owner on RavenDB.");
        if (consumer.RavenUrls is not { Length: > 0 } urls || string.IsNullOrEmpty(consumer.RavenDatabase))
            throw new InvalidOperationException($"Module '{consumer.Name}' registered no RavenDB location.");
        if (string.Equals(consumer.RavenDatabase, documentStore.Database, StringComparison.OrdinalIgnoreCase)
            && urls.Any(u => documentStore.Urls.Contains(u, StringComparer.OrdinalIgnoreCase)))
            throw new InvalidOperationException($"Module '{consumer.Name}' shares this module's database: ETL would loop.");

        var name = TaskName(consumer.Name);
        await documentStore.Maintenance.SendAsync(new PutConnectionStringOperation<RavenConnectionString>(new RavenConnectionString
        {
            Name = name,
            Database = consumer.RavenDatabase,
            TopologyDiscoveryUrls = urls,
        }), cancellationToken);

        var configuration = new RavenEtlConfiguration
        {
            Name = name,
            ConnectionStringName = name,
            Transforms = feeds.Select(feed => new Transformation
            {
                Name = feed.Collection,
                Collections = { feed.Collection },
                Script = EtlScript.For(feed),
            }).ToList(),
        };

        var existing = await documentStore.Maintenance.SendAsync(new GetOngoingTaskInfoOperation(name, OngoingTaskType.RavenEtl), cancellationToken);
        if (existing is null)
        {
            await documentStore.Maintenance.SendAsync(new AddEtlOperation<RavenConnectionString>(configuration), cancellationToken);
            logger.LogInformation("Created ETL task {Task} with {Count} collection(s)", name, configuration.Transforms.Count);
        }
        else if (!SameScripts(existing as OngoingTaskRavenEtl, configuration))
        {
            await documentStore.Maintenance.SendAsync(new UpdateEtlOperation<RavenConnectionString>(existing.TaskId, configuration), cancellationToken);
            logger.LogInformation("Updated ETL task {Task} to {Count} collection(s)", name, configuration.Transforms.Count);
        }
    }

    /// <summary>
    /// The state of the ETL task to <paramref name="consumer"/>: null when it is healthy, else why not. A missing task,
    /// a disabled one, or one in error is unhealthy (D13).
    /// </summary>
    public async Task<string?> CheckAsync(string consumer, CancellationToken cancellationToken)
    {
        if (store is null)
            return "No RavenDB store.";
        var task = await store.Maintenance.SendAsync(new GetOngoingTaskInfoOperation(TaskName(consumer), OngoingTaskType.RavenEtl), cancellationToken);
        return task switch
        {
            null => "The ETL task is missing.",
            { TaskState: OngoingTaskState.Disabled } => "The ETL task is disabled.",
            { Error: { Length: > 0 } error } => $"The ETL task reports: {error}",
            _ => null,
        };
    }

    /// <summary>Removes every <c>spark-etl-*</c> task whose consumer is not in <paramref name="keep"/> (fixes F-E).</summary>
    public async Task RemoveAllExceptAsync(IReadOnlySet<string> keep, CancellationToken cancellationToken)
    {
        if (store is null)
            return;
        var record = await store.Maintenance.Server.SendAsync(new GetDatabaseRecordOperation(store.Database), cancellationToken);
        if (record is null)
            return;
        foreach (var etl in record.RavenEtls.Where(e => e.Name.StartsWith(TaskPrefix, StringComparison.Ordinal)).ToList())
        {
            if (keep.Contains(etl.Name[TaskPrefix.Length..]))
                continue;
            await store.Maintenance.SendAsync(new DeleteOngoingTaskOperation(etl.TaskId, OngoingTaskType.RavenEtl), cancellationToken);
            await store.Maintenance.SendAsync(new RemoveConnectionStringOperation<RavenConnectionString>(new RavenConnectionString { Name = etl.ConnectionStringName }), cancellationToken);
            logger.LogInformation("Removed ETL task {Task}: its consumer no longer takes ETL from this module", etl.Name);
        }
    }

    internal static string TaskName(string consumer) => TaskPrefix + consumer.ToLowerInvariant();

    private static bool SameScripts(OngoingTaskRavenEtl? existing, RavenEtlConfiguration wanted)
    {
        if (existing?.Configuration is not { } current || current.Transforms.Count != wanted.Transforms.Count)
            return false;
        return wanted.Transforms.All(w => current.Transforms.Any(c => c.Name == w.Name && c.Script == w.Script && !c.Disabled));
    }

    /// <summary><c>GET /license/status</c> → <c>HasRavenEtl</c> (R1: a top-level boolean).</summary>
    private sealed class GetEtlLicenceOperation : IServerOperation<bool>
    {
        public RavenCommand<bool> GetCommand(DocumentConventions conventions, JsonOperationContext context) => new Command();

        private sealed class Command : RavenCommand<bool>
        {
            public override bool IsReadRequest => true;

            public override HttpRequestMessage CreateRequest(JsonOperationContext ctx, ServerNode node, out string url)
            {
                url = $"{node.Url}/license/status";
                return new HttpRequestMessage { Method = HttpMethod.Get };
            }

            public override void SetResponse(JsonOperationContext context, BlittableJsonReaderObject? response, bool fromCache)
            {
                if (response is null) return;
                using var json = JsonDocument.Parse(response.ToString());
                Result = json.RootElement.TryGetProperty("HasRavenEtl", out var etl) && etl.ValueKind == JsonValueKind.True;
            }
        }
    }
}

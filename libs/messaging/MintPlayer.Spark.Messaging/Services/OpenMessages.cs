using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using Newtonsoft.Json;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Messaging.Services;

/// <inheritdoc cref="IOpenMessages"/>
[Register(typeof(IOpenMessages), ServiceLifetime.Singleton)]
internal sealed partial class OpenMessages : IOpenMessages
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly IOptions<SparkMessagingOptions> options;

    public async Task<IReadOnlyList<SparkOpenMessage<TMessage>>> GetAsync<TMessage>(string coalesceKey, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(coalesceKey);

        using var session = store.OpenSession();
        // The declared view, never a collection query (#536 D42), and waiting for it: a message committed a moment ago
        // is exactly the one a caller asks about.
        var rows = await session.ToListAsync(
            session.Query<SparkMessageState, SparkMessages_ByState>(options.Value.CoalesceQueryWait).Where(m => m.CoalesceKey == coalesceKey
                && (m.Status == EMessageStatus.Pending || m.Status == EMessageStatus.Failed || m.Status == EMessageStatus.Processing)),
            cancellationToken);

        var ids = rows.Select(r => r.Id).OfType<string>().ToList();
        if (ids.Count == 0)
            return [];

        // The view may lag the documents (RavenDB): what counts is each message as stored now.
        var typeName = QueueNames.Derive(typeof(TMessage));
        return (await session.LoadAsync<SparkMessage>(ids, cancellationToken)).Values.OfType<SparkMessage>()
            .Where(m => m.CoalesceKey == coalesceKey
                && (m.Status is EMessageStatus.Pending or EMessageStatus.Failed or EMessageStatus.Processing)
                && Type.GetType(m.MessageType) is { } type && QueueNames.Derive(type) == typeName)
            .OrderBy(m => m.QueuedAtUtc ?? DateTime.MaxValue).ThenBy(m => m.CreatedAtUtc).ThenBy(m => m.Id, StringComparer.Ordinal)
            .Select(m => new SparkOpenMessage<TMessage>(JsonConvert.DeserializeObject<TMessage>(m.PayloadJson)!, m.Status == EMessageStatus.Processing))
            .ToList();
    }
}

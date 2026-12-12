using MintPlayer.Entities;
using MintPlayer.Media;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Migrations;

namespace MintPlayer.Migrations;

/// <summary>
/// Queues the thumbnails of every song's existing media once (#601 D14), so the song pages have their header
/// right after the deploy that introduces it, not after each song's next edit.
/// </summary>
/// <remarks>
/// It only enqueues: the platforms are asked by <see cref="MediaUrlsAddedRecipient"/>, because a throwing
/// migration aborts startup. Streams the songs' collection, which needs no index on RavenDB.
/// </remarks>
public partial class M_202611081200_BackfillMediaThumbnails : ISparkMigration
{
    public static long Version => 202611081200;
    public static string? Description => "Queue the thumbnails of every song's media";

    /// <summary>URLs per message: one message's failure retries at most this many platform requests.</summary>
    internal const int BatchSize = 100;

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly IMessageBus messageBus;
    [Inject] private readonly ILogger<M_202611081200_BackfillMediaThumbnails> logger;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        var urls = new HashSet<string>(StringComparer.Ordinal);
        await foreach (var song in session.StreamAsync(session.Query<Song>(), cancellationToken))
            foreach (var medium in song.Document.Media)
                if (MediaUrl.TryParse(medium.Value) is not null)
                    urls.Add(medium.Value);

        foreach (var batch in urls.Chunk(BatchSize))
            await messageBus.BroadcastAsync(new MediaUrlsAdded(batch), cancellationToken);

        logger.LogInformation("Queued the thumbnails of {Count} media URLs", urls.Count);
    }
}

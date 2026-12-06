using MintPlayer.Entities;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Migrations;

namespace MintPlayer.Migrations;

/// <summary>
/// Stores <see cref="Song.MediaRefs"/> on every song saved before it existed (#756 M5, PRD D2 and D12), so
/// <c>Songs_ByYouTubeId</c> finds them right after the deploy, not after each song's next edit.
/// </summary>
/// <remarks>
/// A stored getter keeps the value of the document's last save on every store, so the migration loads each song and
/// saves it: the save writes the getter's value. A song whose references are already stored is not written. Each batch
/// has a session of its own, which keeps every session within RavenDB's request budget.
/// </remarks>
public partial class M_202612051200_SongMediaRefs : ISparkMigration
{
    public static long Version => 202612051200;
    public static string? Description => "Store each song's media references";

    /// <summary>Songs loaded and saved per session.</summary>
    internal const int BatchSize = 100;

    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ILogger<M_202612051200_SongMediaRefs> logger;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        var ids = new List<string>();
        using (var reader = store.OpenSession())
        {
            await foreach (var song in reader.StreamAsync(reader.Query<Song>(), cancellationToken))
                if (song.Id is { } id)
                    ids.Add(id);
        }

        var written = 0;
        foreach (var batch in ids.Chunk(BatchSize))
        {
            using var session = store.OpenSession();
            var songs = await session.LoadAsync<Song>(batch, cancellationToken);
            written += songs.Values.OfType<Song>().Count(session.HasChanged);
            await session.SaveChangesAsync(cancellationToken);
        }

        logger.LogInformation("Stored the media references of {Written} of {Count} songs", written, ids.Count);
    }
}

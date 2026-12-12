using System.Linq.Expressions;
using MintPlayer.Entities;
using MintPlayer.Spark.Abstractions.Views;

namespace MintPlayer.Indexes;

/// <summary>
/// Songs by a player's media id, on every platform <see cref="Media.MediaUrl"/> knows (YouTube, Vimeo, Dailymotion,
/// SoundCloud, Spotify, files): a row per reference in <see cref="Song.MediaRefs"/>, whose id is the song's. The lookup
/// behind <c>GET /api/songs/media/{platform}/{id}</c> (#756 D12). Soft-deleted songs have no rows.
/// </summary>
/// <remarks>
/// It keeps the name of the native index it replaces, though that index read YouTube ids only (a <c>Regex</c> in its
/// map, which no store but RavenDB can run): on RavenDB the deploy deletes the old <c>Songs/ByYouTubeId</c> only for a
/// view of the same name, and a view under another name would leave it indexing for nothing (PRD D7).
/// </remarks>
public sealed class Songs_ByYouTubeId : SparkView<SongMediaRef>
{
    public override Expression<Func<ISparkViewSource, IQueryable<SongMediaRef>>> Map => s =>
        from song in s.Set<Song>()
        where song.IsDeleted != true
        from media in song.MediaRefs
        select new SongMediaRef { Id = s.IdOf(song), Media = media };
}

/// <summary>One media reference of a song (<c>youtube/dQw4w9WgXcQ</c>), a row of <see cref="Songs_ByYouTubeId"/>.</summary>
public class SongMediaRef
{
    /// <summary>The song's id; every reference of one song has it.</summary>
    public string? Id { get; set; }

    public string Media { get; set; } = string.Empty;
}

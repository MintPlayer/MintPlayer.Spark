using MintPlayer.Entities;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;

namespace MintPlayer;

/// <summary>The catalog (people, artists, songs, their tags and medium types) and the users' playlists.</summary>
public partial class MintPlayerContext : SparkContext
{
    public IQueryable<Person> People => Session.Query<Person>();
    public IQueryable<Artist> Artists => Session.Query<Artist>();
    public IQueryable<Song> Songs => Session.Query<Song>();
    public IQueryable<MediumType> MediumTypes => Session.Query<MediumType>();
    public IQueryable<Tag> Tags => Session.Query<Tag>();
    public IQueryable<TagCategory> TagCategories => Session.Query<TagCategory>();
    public IQueryable<Playlist> Playlists => Session.Query<Playlist>();

    // The documents outside the model (#756 M8j): [IgnoreProperty] keeps each out of it, and a store with a schema creates
    // its table. The users' likes (the legacy import writes them; Likes_Count reads them) and the thumbnail cache.
    [IgnoreProperty] public IQueryable<UserLike> UserLikes => Session.Query<UserLike>();
    [IgnoreProperty] public IQueryable<Media.MediaThumbnail> MediaThumbnails => Session.Query<Media.MediaThumbnail>();
}

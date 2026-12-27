using Mintbeats.Entities;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;

namespace Mintbeats;

/// <summary>
/// The songs, their members and invitations. A song's content stays outside the model: only the editor's API touches it
/// (docs/mintbeats_PRD.md §4.7).
/// </summary>
public partial class MintbeatsContext : SparkContext
{
    public IQueryable<Song> Songs => Session.Query<Song>();

    public IQueryable<SongMember> SongMembers => Session.Query<SongMember>();

    public IQueryable<SongInvitation> SongInvitations => Session.Query<SongInvitation>();

    /// <summary>The gallery (D32).</summary>
    public IQueryable<Publication> Publications => Session.Query<Publication>();

    /// <summary>The instruments users ask for (D62).</summary>
    public IQueryable<InstrumentRequest> InstrumentRequests => Session.Query<InstrumentRequest>();

    // The documents outside the model: [IgnoreProperty] keeps each out of it, and a store with a schema creates its table.
    [IgnoreProperty] public IQueryable<SongContent> SongContents => Session.Query<SongContent>();
    [IgnoreProperty] public IQueryable<SongTrackContent> SongTrackContents => Session.Query<SongTrackContent>();
    [IgnoreProperty] public IQueryable<SongSave> SongSaves => Session.Query<SongSave>();
    [IgnoreProperty] public IQueryable<SongVersion> SongVersions => Session.Query<SongVersion>();
    [IgnoreProperty] public IQueryable<SongAudio> SongAudios => Session.Query<SongAudio>();
    [IgnoreProperty] public IQueryable<BlockedAudio> BlockedAudios => Session.Query<BlockedAudio>();
    [IgnoreProperty] public IQueryable<GalleryProfile> GalleryProfiles => Session.Query<GalleryProfile>();
}

using Cadenza.Entities;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;

namespace Cadenza;

/// <summary>
/// The songs, their members and invitations. A song's content stays outside the model: only the editor's API touches it
/// (docs/cadenza_PRD.md §4.7).
/// </summary>
public partial class CadenzaContext : SparkContext
{
    public IQueryable<Song> Songs => Session.Query<Song>();

    public IQueryable<SongMember> SongMembers => Session.Query<SongMember>();

    public IQueryable<SongInvitation> SongInvitations => Session.Query<SongInvitation>();

    // The documents outside the model: [IgnoreProperty] keeps each out of it, and a store with a schema creates its table.
    [IgnoreProperty] public IQueryable<SongContent> SongContents => Session.Query<SongContent>();
    [IgnoreProperty] public IQueryable<SongTrackContent> SongTrackContents => Session.Query<SongTrackContent>();
    [IgnoreProperty] public IQueryable<SongSave> SongSaves => Session.Query<SongSave>();
}

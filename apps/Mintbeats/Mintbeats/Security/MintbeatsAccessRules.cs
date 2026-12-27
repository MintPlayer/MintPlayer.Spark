using Mintbeats.CustomActions;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using Mintbeats.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Moderation;

namespace Mintbeats.Security;

/// <summary>
/// Which rows a caller reaches through Spark's pages (docs/mintbeats_PRD.md D10): the songs they own or are a member of, and
/// their members and invitations. The editor's <c>/api/songs</c> asks <see cref="SongAccess"/>, which answers the same.
/// Nobody else reaches a song, an administrator included: songs are private (D31).
/// </summary>
public sealed partial class MintbeatsAccessRules : SparkAccessRules
{
    [Inject] private readonly SongAccess access;
    // Not GalleryService: that one reads through these rules.
    [Inject] private readonly IPermissionService permissions;

    /// <param name="UserId">The signed-in user, or null for a visitor.</param>
    /// <param name="MemberOf">The songs the user is a member of. Ignores case: a document id does.</param>
    /// <param name="Edits">Those of them the user may change.</param>
    public sealed record Viewer(string? UserId, IReadOnlyCollection<string> MemberOf, IReadOnlyCollection<string> Edits);

    /// <param name="Moderates">Holds <c>Remove/Publication</c> (security.json): the moderators.</param>
    public sealed record Listener(string? UserId, bool Moderates);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<MintbeatsAccessRules, Viewer>(async (self, ct) =>
        {
            if (self.access.UserId is not { } userId)
                return new(null, [], []);
            var roles = await self.access.MembershipsAsync(userId, ct);
            return new(
                userId,
                new HashSet<string>(roles.Keys, StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(roles.Where(r => r.Value >= ESongRole.Editor).Select(r => r.Key), StringComparer.OrdinalIgnoreCase));
        });

        // A visitor's UserId is null, which no song's CreatedBy equals: CreatedBy is compared only when somebody is signed in.
        rules.For<Song>().Using<Viewer>("Own songs and songs shared with me")
            .Read((row, me) => (me.UserId != null && row.CreatedBy == me.UserId) || me.MemberOf.Contains(row.Id!))
            .Write((row, me) => (me.UserId != null && row.CreatedBy == me.UserId) || me.Edits.Contains(row.Id!))
            .New((row, me) => me.UserId != null)
            .Delete((row, me) => me.UserId != null && row.CreatedBy == me.UserId)
            .Action("ShareLink", (row, me) => me.UserId != null && row.CreatedBy == me.UserId)
            .Action("RevokeShareLink", (row, me) => me.UserId != null && row.CreatedBy == me.UserId)
            .Action(InviteSongMemberAction.Name, (row, me) => me.UserId != null && row.CreatedBy == me.UserId)
            .Action(PublishSongAction.Name, (row, me) => me.UserId != null && row.CreatedBy == me.UserId)
            .Action(CopySongAction.Name, (row, me) => (me.UserId != null && row.CreatedBy == me.UserId) || me.MemberOf.Contains(row.Id!));

        rules.For<SongMember>().Using<Viewer>("Members of my songs")
            .Read((row, me) => (me.UserId != null && row.OwnerId == me.UserId) || me.MemberOf.Contains(row.SongId))
            .Write((row, me) => me.UserId != null && row.OwnerId == me.UserId)
            // The owner removes anybody; a member removes themself.
            .Delete((row, me) => me.UserId != null && (row.OwnerId == me.UserId || row.UserId == me.UserId));

        rules.For<SongInvitation>().Using<Viewer>("Invitations to my songs")
            .Read((row, me) => me.UserId != null && row.OwnerId == me.UserId)
            .WriteAsRead();

        // The right itself exists only while the gallery is open (GalleryMembership). A song that was removed stays visible to
        // its author, who has to read why, and to the moderators. Nobody writes one through Spark: no right is granted.
        rules.Scope<MintbeatsAccessRules, Listener>(async (self, _) => new(self.access.UserId, await self.permissions.IsAllowedAsync(ModerationRights.Remove, nameof(Publication))));
        rules.For<Publication>().Using<Listener>("The gallery")
            .Read((row, me) => row.RemovedAt == null || me.Moderates || (me.UserId != null && row.AuthorId == me.UserId))
            .WriteAsRead()
            .Hide([nameof(Publication.AuthorId)], unless: (row, me) => me.Moderates, on: ["Read", "Query"]);

        // D62: whoever is signed in sees them all. An author changes or withdraws their own until it is decided, and only the
        // moderators decide.
        rules.For<InstrumentRequest>().Using<Listener>("Requests for an instrument")
            .Read((row, me) => me.UserId != null)
            .Write((row, me) => me.Moderates || (me.UserId != null && row.AuthorId == me.UserId && row.Status == EInstrumentRequestStatus.Requested))
            .Hide([nameof(InstrumentRequest.AuthorId)], unless: (row, me) => me.Moderates, on: ["Read", "Query"])
            .Hide([nameof(InstrumentRequest.Status), nameof(InstrumentRequest.Answer)], unless: (row, me) => me.Moderates, on: ["New", "Edit"]);
    }
}

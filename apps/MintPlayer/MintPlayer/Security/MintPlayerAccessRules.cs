using MintPlayer.Entities;
using MintPlayer.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;

namespace MintPlayer.Security;

/// <summary>Which rows a caller reaches. Deleted rows are hidden by SoftDelete, on custom queries too.</summary>
public sealed partial class MintPlayerAccessRules : SparkAccessRules
{
    [Inject] private readonly MintPlayerAccess access;
    [Inject] private readonly IPermissionService permissions;

    /// <param name="ReadsAll">Holds <c>ReadAll/Playlist</c> (security.json): the administrators.</param>
    public sealed record Listener(string? UserId, bool ReadsAll);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<MintPlayerAccessRules, Listener>(async (self, ct) => new(
            self.access.UserId,
            self.access.UserId is not null && await self.permissions.IsAllowedAsync("ReadAll", nameof(Playlist), ct)));

        // A new playlist becomes its creator's (PlaylistActions), whatever was posted.
        rules.For<Playlist>().Using<Listener>("Own and public playlists")
            .Read((row, me) => me.ReadsAll || row.IsPublic || row.OwnerId == me.UserId)
            .Write((row, me) => me.ReadsAll || row.OwnerId == me.UserId)
            .New((row, me) => true);

        rules.NoRowRule(
            "The music catalog is public by design, as it was on the legacy site: every visitor reads every row. Writing is an administrator right.",
            typeof(Artist), typeof(MediumType), typeof(Person), typeof(Song), typeof(Tag), typeof(TagCategory));
    }
}

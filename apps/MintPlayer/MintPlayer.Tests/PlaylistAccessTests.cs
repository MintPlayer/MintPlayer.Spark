using MintPlayer.Entities;
using MintPlayer.Security;

namespace MintPlayer.Tests;

/// <summary>Who reaches which playlist, written out from the rule that was on the actions class (#912, M2).</summary>
public class PlaylistAccessTests
{
    private static readonly AccessRulesEvaluator Rules = AccessRulesEvaluator.Of<MintPlayerAccessRules>();

    [Theory]
    //          who             all    owner          public reads  writes
    [InlineData("users/alice", false, "users/alice", false, true, true)]
    [InlineData("users/bob", false, "users/alice", false, false, false)]
    [InlineData("users/bob", false, "users/alice", true, true, false)]
    [InlineData(null, false, "users/alice", true, true, false)]
    [InlineData(null, false, "users/alice", false, false, false)]
    [InlineData(null, false, null, false, false, false)]
    [InlineData("users/admin", true, "users/alice", false, true, true)]
    public void A_playlist_is_its_owners_and_a_public_one_is_everyones_to_read(
        string? userId, bool readsAll, string? owner, bool isPublic, bool reads, bool writes)
    {
        var playlist = new Playlist { OwnerId = owner, IsPublic = isPublic };
        var listener = new MintPlayerAccessRules.Listener(userId, readsAll);

        Rules.Allows(playlist, listener, "Query").Should().Be(reads);
        Rules.Allows(playlist, listener, "Read").Should().Be(reads);
        Rules.Allows(playlist, listener, "Edit").Should().Be(writes);
        Rules.Allows(playlist, listener, "Delete").Should().Be(writes);
        Rules.Allows(playlist, listener, "New").Should().BeTrue("a new playlist becomes its creator's before it is stored");
    }

    [Fact]
    public void The_catalog_is_public_by_a_stated_reason()
    {
        foreach (var type in (Type[])[typeof(Artist), typeof(MediumType), typeof(Person), typeof(Song), typeof(Tag), typeof(TagCategory)])
            Rules.IsExempt(type).Should().BeTrue(type.Name);
    }
}

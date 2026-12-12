using MintPlayer.Entities;
using MintPlayer.Indexes;
using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Tests.Catalog;

/// <summary>
/// #756 M5: <c>Likes_Count</c> is a view (a fan-out over both lists, joined, reduced per subject), and it sums what the
/// native index summed.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class LikesCountTests : SparkTestDriver<MintPlayerContext>
{
    [Fact]
    public async Task Sums_the_likes_and_dislikes_of_every_user_per_subject()
    {
        using (var session = OpenSession())
        {
            await session.StoreAsync(new UserLike { Id = Id<UserLike>.FromTrusted("userlikes/alice"), UserId = "alice", Likes = ["songs/1", "songs/2"], Dislikes = ["songs/3"] }, "userlikes/alice");
            await session.StoreAsync(new UserLike { Id = Id<UserLike>.FromTrusted("userlikes/bob"), UserId = "bob", Likes = ["songs/1"], Dislikes = ["songs/2"] }, "userlikes/bob");
            await session.StoreAsync(new UserLike { Id = Id<UserLike>.FromTrusted("userlikes/carol"), UserId = "carol" }, "userlikes/carol");
            await session.SaveChangesAsync();
        }
        await WaitForConsistencyAsync();

        using var reader = OpenSession();
        var counts = await reader.ToListAsync(reader.Query<LikeCount, Likes_Count>());

        counts.Select(c => (c.SubjectId, c.Likes, c.Dislikes)).OrderBy(c => c.SubjectId).Should().Equal(
            ("songs/1", 2, 0),
            ("songs/2", 1, 1),
            ("songs/3", 0, 1));
    }
}

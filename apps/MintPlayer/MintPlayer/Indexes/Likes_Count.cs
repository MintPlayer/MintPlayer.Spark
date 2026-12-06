using System.Linq.Expressions;
using MintPlayer.Entities;
using MintPlayer.Spark.Abstractions.Views;

namespace MintPlayer.Indexes;

/// <summary>
/// Like and dislike totals per subject. A <see cref="UserLike"/> holds one user's liked and disliked subject ids, so
/// the totals need a fan-out map-reduce: every list item is a row, the two maps are joined, and the reduce sums them
/// per subject. A RavenDB map-reduce index, a <c>GROUP BY</c> view in SQL, a grouping in memory.
/// </summary>
/// <remarks>
/// It keeps the name of the native index it replaces (#756 M5, PRD D7): on RavenDB the deploy deletes the old
/// <c>Likes/Count</c> and builds this view, and startup waits for that build. Eventually consistent like any index: a
/// count read right after a like can lag, so a like endpoint waits for consistency before it returns the totals.
/// </remarks>
public sealed class Likes_Count : SparkView<LikeCount>
{
    public override Expression<Func<ISparkViewSource, IQueryable<LikeCount>>> Map => s =>
        (from u in s.Set<UserLike>()
         from subjectId in u.Likes
         select new LikeCount { SubjectId = subjectId, Likes = 1, Dislikes = 0 })
        .Concat(
         from u in s.Set<UserLike>()
         from subjectId in u.Dislikes
         select new LikeCount { SubjectId = subjectId, Likes = 0, Dislikes = 1 });

    public override Expression<Func<IEnumerable<LikeCount>, IEnumerable<LikeCount>>> Reduce => rows =>
        from r in rows
        group r by r.SubjectId into g
        select new LikeCount { SubjectId = g.Key, Likes = g.Sum(x => x.Likes), Dislikes = g.Sum(x => x.Dislikes) };
}

/// <summary>The totals of one subject, a row of <see cref="Likes_Count"/>.</summary>
public class LikeCount
{
    public string SubjectId { get; set; } = string.Empty;
    public int Likes { get; set; }
    public int Dislikes { get; set; }
}

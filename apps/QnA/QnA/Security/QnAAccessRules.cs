using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.Authorization.Services;
using QnA.Actions;
using QnA.Entities;
using QnA.Services;

namespace QnA.Security;

/// <summary>
/// Which rows a caller reaches. Everyone signed in holds <c>Edit</c> and <c>Delete</c> on posts (security.json), so the row
/// decides. Soft deletion, and "a translation opens with its question" (Contributions), come on top from their packages.
/// </summary>
/// <remarks>
/// ⚠️ <c>IsDraft != true</c>, never <c>!row.IsDraft</c>: a document without the field is not a draft, and RavenDB drops it from
/// <c>!x</c> (#460 PRD §4.1 S3).
/// </remarks>
#pragma warning disable SPARK072 // Replaced on purpose, for the reason given.
[ReplacesAccessRule(AccountRules.OwnAccount, Reason = "The name of whoever wrote a visible post is public, beside that post.")]
#pragma warning restore SPARK072
public sealed partial class QnAAccessRules : SparkAccessRules
{
    [Inject] private readonly QnAAccess access;
    [Inject] private readonly ISparkSession session;

    public sealed record Member(string? UserId, bool IsModerator);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<QnAAccessRules, Member>(async (self, _) => new(self.access.UserId, await self.access.IsModeratorAsync()));

        // A draft is its author's alone. Any signed-in user may open a published question for editing, because anyone may
        // translate it: the target's Edit is what lets a translator save their version. Everything else of the question stays
        // its author's and the moderators': the save drops it from anyone else, silently.
        rules.For<Question>().Using<Member>("Drafts and authors")
            .Read((row, me) => row.IsDraft != true || row.AuthorId == me.UserId)
            .WriteAsRead()
            .Edit((row, me) => me.UserId != null && (row.IsDraft != true || row.AuthorId == me.UserId))
            .Delete((row, me) => (row.IsDraft != true || row.AuthorId == me.UserId) && (me.IsModerator || row.AuthorId == me.UserId))
            .Hide([.. QuestionActions.AuthorOnlyAttributes], unless: (row, me) => me.IsModerator || row.AuthorId == me.UserId, on: ["Edit"]);

        rules.For<Answer>().Using<Member>("Authors")
            .Read((row, me) => true)
            .WriteAsRead()
            .Edit((row, me) => me.IsModerator || row.AuthorId == me.UserId)
            .Delete((row, me) => me.IsModerator || row.AuthorId == me.UserId);

        rules.For<SparkUser>().Using("Visible authors")
            .Check<QnAAccessRules>(
                "An account is readable while it wrote a visible post, and posts are other documents than the account.",
                async (self, rows, context, ct) => context.Action is "Read" or "Query" ? await self.VisibleAuthorsAsync(rows, ct) : []);

        // An open end, stated as it is: its sibling, the contribution, does follow the question.
        rules.NoRowRule("The translation that is shown now, which does not check whether the caller may see its question.", typeof(QuestionTranslationsCurrent));
    }

    /// <summary>
    /// The accounts with a published question or a live answer. A moderator who only edited, or someone with only drafts or deleted
    /// posts, stays unreadable, and a reference to them shows the placeholder. SparkUser's model declares the name alone.
    /// </summary>
    private async Task<IReadOnlyCollection<SparkUser>> VisibleAuthorsAsync(IReadOnlyList<SparkUser> users, CancellationToken cancellationToken)
    {
        string[] ids = [.. users.Select(user => user.Id).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase)];
        var authors = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        // `!= true`, not `== false`: an absent field matches neither `== false` nor `!x` in RavenDB.
        authors.UnionWith((await session.ToListAsync(session.Query<Question>()
            .Where(q => ids.Contains(q.AuthorId) && q.IsDeleted != true && q.IsDraft != true)
            .Select(q => q.AuthorId).Distinct(), cancellationToken)).OfType<string>());
        if (ids.Any(id => !authors.Contains(id)))
            authors.UnionWith((await session.ToListAsync(session.Query<Answer>()
                .Where(a => ids.Contains(a.AuthorId) && a.IsDeleted != true)
                .Select(a => a.AuthorId).Distinct(), cancellationToken)).OfType<string>());
        return [.. users.Where(user => user.Id is { } id && authors.Contains(id))];
    }
}

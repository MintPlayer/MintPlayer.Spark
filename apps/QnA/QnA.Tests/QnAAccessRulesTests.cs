using MintPlayer.Assertions;
using MintPlayer.Spark.Testing;
using QnA.Entities;
using QnA.Security;

namespace QnA.Tests;

/// <summary>Who reaches which post, written out from the rules that were on the actions classes (#912, M2).</summary>
public class QnAAccessRulesTests
{
    private static readonly AccessRulesEvaluator Rules = AccessRulesEvaluator.Of<QnAAccessRules>();

    [Theory]
    //          who             moderator draft  reads  edits  deletes
    [InlineData("users/author", false, false, true, true, true)]
    [InlineData("users/author", false, true, true, true, true)]
    [InlineData("users/other", false, false, true, true, false)]
    [InlineData("users/other", false, true, false, false, false)]
    [InlineData("users/moderator", true, false, true, true, true)]
    [InlineData("users/moderator", true, true, false, false, false)]
    [InlineData(null, false, false, true, false, false)]
    [InlineData(null, false, true, false, false, false)]
    public void A_draft_is_its_authors_and_a_published_question_is_everyones_to_translate(
        string? userId, bool moderator, bool draft, bool reads, bool edits, bool deletes)
    {
        var question = new Question { AuthorId = "users/author", IsDraft = draft };
        var member = new QnAAccessRules.Member(userId, moderator);

        Rules.Allows(question, member, "Query").Should().Be(reads);
        Rules.Allows(question, member, "Read").Should().Be(reads);
        Rules.Allows(question, member, "Edit").Should().Be(edits);
        Rules.Allows(question, member, "Delete").Should().Be(deletes);
        Rules.Allows(question, member, "UpvoteQuestion").Should().Be(reads, "a custom action follows the read rule");
    }

    [Theory]
    [InlineData("users/author", false, true)]
    [InlineData("users/moderator", true, true)]
    [InlineData("users/other", false, false)]
    [InlineData(null, false, false)]
    public void An_answer_is_everyones_to_read_and_its_authors_and_moderators_to_write(string? userId, bool moderator, bool writes)
    {
        var answer = new Answer { AuthorId = "users/author" };
        var member = new QnAAccessRules.Member(userId, moderator);

        Rules.Allows(answer, member, "Read").Should().BeTrue();
        Rules.Allows(answer, member, "Edit").Should().Be(writes);
        Rules.Allows(answer, member, "Delete").Should().Be(writes);
    }

    [Fact]
    public void A_translator_may_edit_the_translations_of_a_question_and_nothing_else()
    {
        var question = new Question { AuthorId = "users/author" };
        var translator = new QnAAccessRules.Member("users/other", false);

        var hidden = Rules.Hidden(question, translator, "Edit");
        hidden.Should().Contain(nameof(Question.Title));
        hidden.Should().Contain(nameof(Question.AuthorId));
        hidden.Should().NotContain(nameof(Question.Translations));

        Rules.Hidden(question, translator, "Read").Should().BeEmpty("the whole question is public");
        Rules.Hidden(question, new QnAAccessRules.Member("users/author", false), "Edit").Should().BeEmpty();
        Rules.Hidden(question, new QnAAccessRules.Member("users/moderator", true), "Edit").Should().BeEmpty();
    }
}

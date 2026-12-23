using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;
using QnA.Entities;
using QnA.Services;
using MintPlayer.Spark.Abstractions.Storage;

namespace QnA.Actions;

/// <summary>The answers sub-query.</summary>
public partial class AnswerActions : DefaultPersistentObjectActions<Answer>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>
    /// The answers on a question's page. Access rules apply to custom queries like to every other read
    /// path, so deleted answers are hidden here without a word about <c>IsDeleted</c> (SoftDelete).
    /// Source: "Custom.Question_Answers".
    /// </summary>
    public Task<IQueryable<Answer>> Question_Answers(CustomQueryArgs args)
    {
        args.EnsureParent("Question");
        var questionId = args.Parent!.Id;
        return Task.FromResult<IQueryable<Answer>>(session.Query<Answer>().Where(a => a.QuestionId == questionId));
    }
}

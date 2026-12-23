using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Abstractions.Storage;
using QnA.Entities;
using QnA.Services;

namespace QnA.Actions;

/// <summary>
/// Questions: which actions a question offers (#460 D13), and the
/// state change the Close / Reopen actions carry into the save.
/// </summary>
public partial class QuestionActions : DefaultPersistentObjectActions<Question>, IBeforeSave<Question>
{
    [Inject] private readonly QnAAccess access;
    [Inject] private readonly QuestionStateChanges stateChanges;
    [Inject] private readonly ISparkSession session;

    /// <summary>The question's attributes only its author or a moderator writes: all but the translations.</summary>
    public static readonly IReadOnlyCollection<string> AuthorOnlyAttributes = typeof(Question)
        .GetProperties(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance)
        .Select(p => p.Name)
        .Where(name => name is not (nameof(Question.Id) or nameof(Question.Translations)))
        .ToArray();

    /// <summary>
    /// The single source of truth for what a question offers (#460 D13, M3), from the stored question,
    /// the caller and stored answers only — so the page load and the submit agree:
    /// <list type="bullet">
    ///   <item><c>CloseQuestion</c> / <c>ReopenQuestion</c>: only the author or a moderator, and only the one that changes something.</item>
    ///   <item><c>Delete</c>: withheld from the author while the question has answers — other people's work hangs on it. Moderators still delete.</item>
    /// </list>
    /// </summary>
    public override async Task OnDisableActionsAsync(IDisablable target, DisableActionsContext context)
    {
        if (context.TargetKind != DisableActionsTargetKind.PersistentObject || context.Entity is not Question question)
            return;

        var canManage = await access.CanManageAsync(question.AuthorId);
        if (!canManage || question.IsClosed)
            target.DisableActions("CloseQuestion");
        if (!canManage || !question.IsClosed)
            target.DisableActions("ReopenQuestion");

        if (!question.Id.IsEmpty && question.Id.Value is var id && !await access.IsModeratorAsync() && await HasLiveAnswersAsync(id))
            target.DisableActions("Delete");
    }

    /// <summary>Applies a pending Close / Reopen (<see cref="QuestionStateChanges"/>) to the entity being saved.</summary>
    public ValueTask OnBeforeSaveAsync(Question entity, SaveContext context)
    {
        if (!entity.Id.IsEmpty && entity.Id.Value is var id && stateChanges.TryTakeClosed(id, out var isClosed))
            entity.IsClosed = isClosed;
        return ValueTask.CompletedTask;
    }

    /// <summary>
    /// Whether any live answer points at the question. `!= true`, never `!a.IsDeleted`: a document
    /// without the field must count as live (PRD §4.1 S3).
    /// </summary>
    /// <remarks>
    /// A query, so an index: waited on (bounded) so that an answer posted a moment ago counts, and the
    /// load and the submit agree (D13). An index still stale after the bound fails closed — Delete is
    /// withheld, which a reload can lift; offering it wrongly would let the author delete answered work. A store whose
    /// reads are current answers at once.
    /// </remarks>
    private async Task<bool> HasLiveAnswersAsync(string questionId)
    {
        try
        {
            return await session.AnyAsync(session.Query<Answer>(TimeSpan.FromSeconds(3))
                .Where(a => a.QuestionId == questionId && a.IsDeleted != true));
        }
        catch (TimeoutException)
        {
            return true;
        }
    }
}

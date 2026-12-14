using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Spark.Client;

/// <summary>
/// Where a New started from, for <see cref="SparkClient.NewPersistentObjectAsync(Guid,SparkNewOptions?,CancellationToken,SparkRetryHandler?,SparkOperationHandler?)"/>:
/// the same fields ng-spark's <c>NewObjectOptions</c> sends. A standalone New needs none of them.
/// </summary>
/// <remarks>
/// Each origin sets its own fields, and the server refuses a mix (one origin per request):
/// <list type="bullet">
/// <item>A row of a parent's <c>AsDetail</c> collection: <see cref="AsDetailAttribute"/>, <see cref="ParentType"/> and, once the parent is saved, <see cref="ParentId"/>.</item>
/// <item>A sub-query's New: <see cref="ParentType"/>, <see cref="ParentId"/> and <see cref="QueryId"/>, then the same <see cref="SparkSubQueryParent"/> on the create.</item>
/// <item>A reference picker's Add new: <see cref="ParentType"/>, <see cref="ReferenceAttribute"/> and <see cref="Parent"/>, and no <see cref="ParentId"/>.</item>
/// </list>
/// </remarks>
public sealed class SparkNewOptions
{
    /// <summary>The parent's <c>AsDetail</c> attribute the row is for.</summary>
    public string? AsDetailAttribute { get; init; }

    /// <summary>The parent's entity type (the owner's type for a picker).</summary>
    public string? ParentType { get; init; }

    /// <summary>The parent's id. Absent while the parent is unsaved, and for a picker, which sends <see cref="Parent"/>.</summary>
    public string? ParentId { get; init; }

    /// <summary>The sub-query the New started from, by id or alias.</summary>
    public string? QueryId { get; init; }

    /// <summary>The owner's Reference attribute whose picker's <b>Add new</b> asked for the object.</summary>
    public string? ReferenceAttribute { get; init; }

    /// <summary>
    /// A picker's owner as it is on screen, with its own <see cref="PersistentObject.Parent"/> chain.
    /// The server re-reads every stored level by its id and takes an unsaved level's values as input only.
    /// </summary>
    public PersistentObject? Parent { get; init; }

    /// <summary>Free-form arguments, e.g. a picker's <c>searchTerm</c>.</summary>
    public IReadOnlyDictionary<string, string>? Parameters { get; init; }

    /// <summary>The options of a New started from a sub-query on a parent's detail page.</summary>
    public static SparkNewOptions FromSubQuery(SparkSubQueryParent parent)
    {
        ArgumentNullException.ThrowIfNull(parent);
        return new SparkNewOptions
        {
            ParentType = parent.ParentType,
            ParentId = parent.ParentId,
            QueryId = parent.QueryId,
        };
    }
}

/// <summary>
/// The parent a New started from a sub-query on its detail page. Send it on the New and again on the create:
/// without it on the create, the saved object loses its parent.
/// </summary>
/// <param name="ParentType">The parent's type.</param>
/// <param name="ParentId">The parent's id.</param>
/// <param name="QueryId">The sub-query, by id or alias; the parent's type must declare it.</param>
public sealed record SparkSubQueryParent(string ParentType, string ParentId, string QueryId);

using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Spark.Services;

/// <summary>
/// The request flags access rules see through <see cref="Abstractions.Authorization.AccessScopeContext"/>
/// (#460, T2). Set by the query endpoints from the request body, before anything asks row security.
/// </summary>
internal interface IRowRequestState
{
    /// <summary>The request's <c>deleted</c> mode. <see cref="SparkDeletedFilter.Exclude"/> unless a query asked otherwise.</summary>
    SparkDeletedFilter Deleted { get; set; }

    /// <summary>
    /// The CLR type (full name) the <see cref="Deleted"/> mode was asked for — the object opened from
    /// the recycle bin, or the query's entity type. Every other type in the same request (a
    /// reference's display value, the breadcrumb of a referenced row) sees
    /// <see cref="SparkDeletedFilter.Exclude"/>: a deleted answer's live question must not vanish
    /// because the answer was opened with <c>deleted: only</c>. <see langword="null"/> applies the
    /// mode to every type, for a caller that does not know the type.
    /// </summary>
    string? DeletedScopeClrType { get; set; }

    /// <summary>Whether the query being read names a parent (<see cref="Abstractions.Authorization.AccessScopeContext.IsSubQuery"/>).</summary>
    bool IsSubQuery { get; set; }

    /// <summary>The <c>deleted</c> mode access rules see for <paramref name="entityType"/>.</summary>
    SparkDeletedFilter DeletedFor(Type entityType)
        => DeletedScopeClrType is null || string.Equals(DeletedScopeClrType, entityType.FullName, StringComparison.Ordinal)
            ? Deleted
            : SparkDeletedFilter.Exclude;
}

[Register(typeof(IRowRequestState), ServiceLifetime.Scoped)]
internal sealed partial class RowRequestState : IRowRequestState
{
    public SparkDeletedFilter Deleted { get; set; }

    public string? DeletedScopeClrType { get; set; }

    public bool IsSubQuery { get; set; }
}

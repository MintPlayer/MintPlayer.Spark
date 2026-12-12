using System.Linq.Expressions;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace CodeCoverage.Actions;

/// <summary>
/// Row security for project boards on the generic /spark surface.
/// <para>
/// The class name keeps its generic argument — <c>DefaultPersistentObjectActions&lt;GitHubProject&gt;</c>
/// — because <c>ActionsResolver</c> matches actions to types through it and throws without it.
/// </para>
/// <para>
/// Unlike <see cref="RepositoryActions"/> this needs no <c>Query</c>/<c>Read</c> split. That split
/// exists so a disconnected repository stays resolvable by name for published badges and report
/// links; a board has no published surface, so one rule covers both. And unlike repositories there
/// is no anonymous tier at all: an empty owner list yields no boards rather than "the public ones".
/// </para>
/// </summary>
public partial class GitHubProjectActions : DefaultPersistentObjectActions<GitHubProject>, IBeforeSave<GitHubProject>
{
    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly ISparkSession session;

    public override async Task<Expression<Func<GitHubProject, bool>>?> GetRowFilterAsync(string action)
    {
        // Awaiting I/O here is safe by contract: the framework invokes this hook at most once per
        // (entity type, action) per request and caches the result — bounded by the model, never by
        // row count or page size. On a stream the cache refreshes on the periodic re-authorization
        // tick, so the filter is at most that stale. See docs/guide-row-security.md.
        //
        // The corollary is the constraint: because the result is cached per request, the filter has
        // to be a pure function of request-scoped state. Per-row rules belong in IsAllowedAsync,
        // which is genuinely per-row and deliberately not memoized.
        // Reads: the owners the viewer may see. Writes: only those they manage (R39, D-O12) — a board's automation and rules
        // are the account's settings, and a read-only member of the organization reaches its installation too.
        var owners = action is "Query" or "Read"
            ? await visibility.GetAllowedOwnersAsync()
            : await visibility.GetManagedOwnersAsync();

        // Applies to writes as well as reads, deliberately. Boards are mutable through this surface
        // — enabling automation and editing rules is the whole point — so unlike RepositoryActions
        // the WITH CHECK path here is reachable, and this same predicate is what stops a caller
        // editing a board belonging to an owner they do not manage. Returning a read-only filter
        // and assuming writes are denied at the type level would be wrong for this type.
        return GitHubProjectVisibility.Filter(owners);
    }

    /// <summary>
    /// Custom query: the boards of one account, parent-scoped. Source
    /// <c>Custom.Account_Projects</c>, declared on <c>Account</c> so it renders as a sub-query on
    /// the account's page (OD2 — a top-level list <em>and</em> this).
    /// </summary>
    /// <remarks>
    /// A <c>Custom.*</c> source because a <c>Database.*</c> one is refused for a declared
    /// sub-query: a queryable property on the SparkContext cannot express "belonging to this
    /// parent", so it would serve every board under one account's page. Scoping lives here.
    /// <para>
    /// Filtered on <see cref="GitHubProject.Account"/> rather than <c>OwnerLogin</c>. Both would
    /// work today, but the account document id is stable across a GitHub rename while the login is
    /// not — an account that changes its login would otherwise silently show an empty board list.
    /// </para>
    /// <para>
    /// <see cref="GetRowFilterAsync"/> still applies on top of this, so the parent scoping and the
    /// caller's own visibility compose rather than either replacing the other: narrowing to one
    /// account cannot widen what the caller may see.
    /// </para>
    /// </remarks>
    public IQueryable<GitHubProject> Account_Projects(CustomQueryArgs args)
    {
        args.EnsureParent("Account");
        // The view's entities, not its rows: the grid reads every attribute of the document, and a row carries only the
        // indexed ones. On RavenDB the index answers, so the query makes no auto-index (D-O18, #756 M8i).
        return session.Query<GitHubProject, Indexes.GitHubProjects_Overview_View>()
            .Where(p => p.Account == args.Parent!.Id);
    }

    /// <summary>
    /// Stamps each automation rule's <see cref="EventColumnMapping.Id"/> and refuses a board that
    /// maps one event twice.
    /// </summary>
    /// <remarks>
    /// <c>EventColumnMapping.Id</c> documents itself as "derived from the event type, because one
    /// board maps each event at most once" — and nothing derived it. Rules saved with
    /// <c>Id: ""</c>, verified in the database, so <b>every</b> rule on a board shared the same
    /// key.
    /// <para>
    /// ⚠️ This note used to blame the inline collection editor, saying it identifies rows by the key
    /// across saves. It does not — it splices by array index, and nothing in ng-spark reads an
    /// embedded row's id. The blank keys mattered because the <em>save path</em> matches stored rows
    /// against incoming ones by key, which is what preserves server-owned fields and decides the row
    /// type's rights. Two blank-keyed rows are indistinguishable to that comparison.
    /// </para>
    /// <para>
    /// Derived here rather than in the entity's constructor or a property setter because the event
    /// type is not known until the client has filled the row in: the mapper materializes a rule
    /// from posted attribute values, so the earliest point at which an id can be correct is after
    /// mapping and before the write. That is exactly this interceptor.
    /// </para>
    /// <para>
    /// The duplicate check is part of the same fix, not a separate feature. Deriving the id from
    /// the event type is only sound while the event type is unique per board; without the check,
    /// two rules for one event would silently collapse to one key again, and the collision would be
    /// invisible in the database. It is also the honest answer for the user: two rules for the same
    /// event name different target columns, so the pair has no meaning to resolve — one of them
    /// would simply never fire, and which one would depend on ordering.
    /// </para>
    /// <para>
    /// Rules with no event type yet are left alone rather than rejected. The inline editor adds an
    /// empty row before anything is picked, and a board can legitimately be saved for an unrelated
    /// reason — toggling automation off — with a half-filled row present. Such a rule cannot match
    /// a delivery anyway: the recipient resolves rules by event key.
    /// </para>
    /// </remarks>
    public ValueTask OnBeforeSaveAsync(GitHubProject entity, SaveContext context)
    {
        var duplicates = entity.EventMappings
            .Where(m => !string.IsNullOrWhiteSpace(m.EventType))
            .GroupBy(m => m.EventType, StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() > 1)
            .Select(g => g.Key)
            .ToList();

        if (duplicates.Count > 0)
        {
            throw new InvalidOperationException(
                $"This board maps {string.Join(", ", duplicates)} more than once. Each event may "
                + "target only one column per board, so remove the duplicate rule or point the "
                + "existing one at a different column.");
        }

        foreach (var mapping in entity.EventMappings)
        {
            mapping.Id = mapping.EventType ?? string.Empty;
        }

        return ValueTask.CompletedTask;
    }
}

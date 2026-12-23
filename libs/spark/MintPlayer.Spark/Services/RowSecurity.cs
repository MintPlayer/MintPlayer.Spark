using Microsoft.Extensions.Logging;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;
using System.Collections.Concurrent;
using System.Linq.Expressions;
using System.Reflection;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Row-level authorization: whether the current principal may act on one specific row.
/// <para>
/// The entity-type check has already passed by the time anything here runs. This is the second
/// layer — ownership, tenancy, any per-access rule — expressed once by an Actions class and
/// enforced on every path that can return that row.
/// </para>
/// <para>
/// The rules are declared in access rules classes (<see cref="SparkAccessRules"/>, #912): the application's own and those of the
/// libraries, joined with AND. Their expressions compose into the database query where the shapes allow it, and a single row
/// is judged by the same expressions compiled, so a list and a page cannot disagree. <c>VisibleWith</c> and <c>Check</c>
/// refine what the database answered.
/// </para>
/// <para>
/// "Every path" is the point. The detail and edit paths have always filtered; the query path never
/// did, and Spark's list screens go through the query path. So an entity whose rules
/// carefully scoped rows to their owner was correctly protected when opened and disclosed in full
/// on the screen that lists it. The rules cannot live in two places, so both now go through here.
/// </para>
/// </summary>
internal interface IRowSecurity
{
    Task<bool> IsAllowedAsync(Type entityType, string action, object entity);

    /// <summary>
    /// Whether the caller may perform <paramref name="action"/> on every one of
    /// <paramref name="ids"/> — where <paramref name="action"/> is a CUSTOM action's name, not
    /// one of the built-in verbs.
    /// </summary>
    /// <remarks>
    /// <para>
    /// This closes a gap that made <c>ISparkRowRule&lt;T&gt;.IsAllowedAsync</c>'s action parameter
    /// a promise the framework never kept: the detail path passes "Read"/"Edit"/"Delete", but no
    /// custom action's name ever reached a row rule, so a rule could not say "may Archive rows
    /// they own, but not rows they can merely see". Every such policy had to be hand-written
    /// inside each action, with nothing to tell the author it was needed.
    /// </para>
    /// <para>
    /// <b>A refinement, never an entry point.</b> It resolves entities directly and therefore
    /// applies NEITHER the type-level right NOR the collection guard. Call it only for ids that
    /// have just been loaded through the row-gated read path, which applied both — otherwise a
    /// caller-supplied id gets judged by a rule that was never told the id is foreign.
    /// </para>
    /// <para>
    /// Costs no request: the read that named these ids left them tracked, so this is an
    /// identity-map hit. It loads under the DECLARED entity type rather than <c>object</c>,
    /// because an untyped load returns a JObject whenever <c>@Raven-Clr-Type</c> does not resolve
    /// and the reflective hook would then reject its own argument.
    /// </para>
    /// <para>
    /// Batched rather than per-id so it cannot regress into an N+1 if the identity map is ever
    /// cold, and all-or-nothing: an id whose document cannot be resolved is refused, matching
    /// <c>FilterAsync</c>'s stance that unverifiable is not shown.
    /// </para>
    /// </remarks>
    Task<bool> AreAllowedAsync(ISparkSession session, Type entityType, string action, IReadOnlyCollection<string> ids);

    /// <summary>
    /// Whether an access rule governs the rows of this entity type.
    /// <para>
    /// Checked once per query so the strict handling below applies only where someone deliberately
    /// wrote a rule. Types with no rule keep their existing behaviour exactly, which is what makes
    /// failing closed on the unverifiable cases safe to turn on.
    /// </para>
    /// </summary>
    bool HasRowRule(Type entityType);

    /// <summary>
    /// Which kinds of access rule govern this entity type. <see cref="HasRowRule"/> is "any of them"; the
    /// <c>SparkQueryPage&lt;T&gt;</c> refusal must tell them apart and asks here.
    /// </summary>
    RowRuleKinds GetRowRuleKinds(Type entityType)
        => HasRowRule(entityType) ? RowRuleKinds.Filter | RowRuleKinds.DecidesWho : RowRuleKinds.None;

    /// <summary>
    /// Drops rows the caller may not see.
    /// <para>
    /// <paramref name="resultType"/> may be a projection rather than the stored document. The rule
    /// is written against the document, so the document is what gets loaded and evaluated — a
    /// projection carries only the fields an index stored, and judging ownership from a partial
    /// view is how a filter silently passes everything.
    /// </para>
    /// </summary>
    Task<IReadOnlyList<object>> FilterAsync(
        ISparkSession session,
        IReadOnlyList<object> entities,
        Type entityType,
        Type resultType,
        string action,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Pushes the type's row filter into the query itself, when there is one and the shapes allow
    /// it — <paramref name="elementType"/> must be the entity type the filter is written against.
    /// When the query yields an index projection instead, this is a no-op with a diagnostic and
    /// <see cref="FilterAsync"/> remains the enforcement point (batched reload) — the pushdown is
    /// an optimization, never the only gate.
    /// </summary>
    Task<RowFilterComposition> ComposeRowFilterAsync(object queryable, Type entityType, Type elementType, string action, CancellationToken cancellationToken = default);

    /// <summary>
    /// Drops the per-request filter memo (#239 M3). Called on a streaming connection's periodic
    /// re-authorization tick: a scoped memo on a socket would otherwise freeze the row filter for
    /// the whole connection, so a caller whose allow-list shrinks would keep seeing revoked rows
    /// until they disconnect — a liveness bug that is also a security bug. Clearing on the same tick
    /// the type-level re-check already runs bounds staleness to that interval. Also called after a
    /// sub-query's parent is read under its own soft-deletion mode (#460, <c>parentDeleted</c>), so
    /// the filters memoized for the parent are not reused for the rows.
    /// </summary>
    void ResetRequestFilterCache();

    /// <summary>
    /// Per-viewer attribute redaction (#236 G4): asks the access rules which attributes of each
    /// row this caller must not see, and nulls them out of the mapped payload — value gone,
    /// attribute invisible, embedded AsDetail rows included. Redacts rather than omits: dropping
    /// the attribute would break name-indexed clients and leak the rule via schema mismatch.
    /// <para>
    /// Rows may be projections; the hook is typed on the entity, so base documents are batch
    /// loaded (a session-cache hit on every path where <see cref="FilterAsync"/> already ran).
    /// A projected row whose base document can't be found gets everything redacted — unverifiable
    /// is not shown. Zero cost for types with nothing to hide.
    /// </para>
    /// </summary>
    Task RedactAsync(
        ISparkSession session,
        IReadOnlyList<(Abstractions.PersistentObject Po, object Row)> items,
        Type entityType,
        Type resultType,
        string action,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Whether an access rule hides attributes of <paramref name="entityType"/> and the caller is not in
    /// system context — so a caller can skip loading anything to ask it (contributions M2c-2a: breadcrumb token blanking).
    /// </summary>
    bool HidesAttributes(Type entityType) => false;

    /// <summary>
    /// The attributes that the access rules hide on <paramref name="entity"/> from this caller, or null
    /// when they hide none or do not apply (system context). <paramref name="entity"/>
    /// must be an instance of <paramref name="entityType"/>: the rules are written over the entity.
    /// </summary>
    Task<IReadOnlyCollection<string>?> GetProtectedAttributesAsync(Type entityType, string action, object entity)
        => Task.FromResult<IReadOnlyCollection<string>?>(null);

    /// <summary>
    /// The type's filter expression for this caller and action, or null when nothing restricts the caller.
    /// <para>
    /// Exposed so <c>ISparkRowRule&lt;T&gt;</c> can hand an application the raw predicate <em>through
    /// the same per-request memo</em> the pipeline uses. A public service with its own memo would
    /// double the work on any request that touched both a controller and /spark, against a
    /// cap of 30 requests per session — the cap the memo exists to protect (#239).
    /// </para>
    /// </summary>
    Task<LambdaExpression?> GetFilterExpressionAsync(Type entityType, string action);

    /// <summary>
    /// The ids of rows of <paramref name="entityType"/> that exist and that the row rules let the caller read. One request for
    /// all of them. It does not ask the type right.
    /// </summary>
    Task<IReadOnlySet<string>> WhichMayReadAsync(ISparkSession session, Type entityType, IReadOnlyCollection<string> ids)
        => Task.FromResult<IReadOnlySet<string>>(new HashSet<string>());

    /// <summary>
    /// The loaded rows of <paramref name="entityType"/> that the row rules let the caller reach for <paramref name="action"/>.
    /// <paramref name="deleted"/> replaces the mode the request asked for; a rule still honours it only for a caller who may see deleted rows.
    /// </summary>
    Task<IReadOnlyList<object>> FilterLoadedAsync(Type entityType, string action, IReadOnlyList<object> rows, SparkDeletedFilter? deleted = null)
        => Task.FromResult(rows);
}

/// <summary>The kinds of row rule that govern an entity type (#460, spike S5).</summary>
[Flags]
internal enum RowRuleKinds
{
    None = 0,

    /// <summary>At least one rule is an expression, which the database applies.</summary>
    Filter = 1,

    /// <summary>At least one rule refines per row after the database answered: <c>VisibleWith</c> or <c>Check</c>.</summary>
    Refinement = 2,

    /// <summary>At least one rule narrows <em>who</em> sees a row, unlike soft deletion, which hides it from everyone.</summary>
    DecidesWho = 4,
}

/// <summary>The question callers ask of <see cref="RowRuleKinds"/> (#460, spike S5), named once so
/// the call sites and their tests cannot drift apart.</summary>
internal static class RowRuleKindsExtensions
{
    /// <summary>
    /// Whether rows the caller may not see can be removed from an author-paged
    /// <c>SparkQueryPage&lt;T&gt;</c> after the author counted them — which makes its total an
    /// oracle, so the combination is refused. A filter that does not decide who does not count: what it
    /// hides is hidden from everyone, so the only thing a total could reveal is how many rows are, for
    /// example, soft-deleted.
    /// </summary>
    public static bool RefusesAuthorPagedTotals(this RowRuleKinds kinds)
        => (kinds & (RowRuleKinds.Refinement | RowRuleKinds.DecidesWho)) != 0;
}

[Register(typeof(IRowSecurity), ServiceLifetime.Scoped)]
internal partial class RowSecurity : IRowSecurity
{
    [Inject] private readonly ILogger<RowSecurity>? logger;
    [Inject] private readonly Microsoft.AspNetCore.Http.IHttpContextAccessor? httpContextAccessor;
    [Inject] private readonly IRowRequestState? requestState;
    // The declared access rules (#912): the application's class and the libraries' own.
    [Inject] private readonly IAccessRuleRuntime? accessRules;
    [Inject] private readonly IAccessRuleCoverage? coverage;

    /// <summary>Types whose row-security mode has been announced, so the diagnostic logs once.</summary>
    private static readonly ConcurrentDictionary<(Type Type, string Note), bool> announced = new();

    // Per-request memo (#239 M2). RowSecurity is Scoped, so these live exactly one request — one
    // connection for a stream, cleared on the re-auth tick (ResetRequestFilterCache, M3). Plain
    // Dictionary, not Concurrent: a request scope has no internal parallelism in the row paths.
    private readonly Dictionary<(Type EntityType, string Action, SparkDeletedFilter Deleted), Task<LambdaExpression?>> filterExpressionMemo = new();
    private readonly Dictionary<(Type EntityType, string Action, SparkDeletedFilter Deleted), Delegate?> compiledFilterMemo = new();

    public Task<LambdaExpression?> GetFilterExpressionAsync(Type entityType, string action)
        => GetFilterAsync(entityType, action, DeletedFor(entityType));

    public async Task<bool> IsAllowedAsync(Type entityType, string action, object entity)
    {
        var rule = await ResolveEffectiveRuleAsync(entityType, action);
        return rule is null || (await rule([entity])).Count == 1;
    }

    public async Task<IReadOnlyList<object>> FilterLoadedAsync(Type entityType, string action, IReadOnlyList<object> rows, SparkDeletedFilter? deleted = null)
    {
        if (rows.Count == 0) return rows;
        var rule = await ResolveEffectiveRuleAsync(entityType, action, deleted);
        return rule is null ? rows : await rule(rows);
    }

    public async Task<IReadOnlySet<string>> WhichMayReadAsync(ISparkSession session, Type entityType, IReadOnlyCollection<string> ids)
    {
        var documents = await LoadBaseDocumentsAsync(session, entityType, ids);
        // An id may name a document of another collection, which this type's rules were not written for.
        var collection = session.GetCollectionName(entityType);
        var rows = documents
            .Where(d => string.Equals(session.GetStoredCollectionName(d.Value), collection, StringComparison.Ordinal))
            .ToList();
        var rule = await ResolveEffectiveRuleAsync(entityType, "Read");
        var kept = rule is null
            ? null
            : new HashSet<object>(await rule([.. rows.Select(d => d.Value)]), ReferenceEqualityComparer.Instance);
        return rows.Where(d => kept is null || kept.Contains(d.Value)).Select(d => d.Key).ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    public async Task<bool> AreAllowedAsync(ISparkSession session, Type entityType, string action, IReadOnlyCollection<string> ids)
    {
        if (ids.Count == 0) return true;

        var rule = await ResolveEffectiveRuleAsync(entityType, action);
        // Null means that nothing restricts this caller. A type with no row rule at all is
        // unaffected by this gate entirely.
        if (rule is null) return true;

        var documents = await LoadBaseDocumentsAsync(session, entityType, ids);
        var rows = new List<object>(ids.Count);
        foreach (var id in ids)
        {
            if (!documents.TryGetValue(id, out var entity)) return false;
            rows.Add(entity);
        }

        return (await rule(rows)).Count == rows.Count;
    }

    public bool HasRowRule(Type entityType) => GetRowRuleKinds(entityType) != RowRuleKinds.None;

    public RowRuleKinds GetRowRuleKinds(Type entityType)
    {
        var kinds = RowRuleKinds.None;

        // A row of such a type follows its parent, and is refused on its own (#912, D5).
        if (coverage?.IsEmbeddedOnly(entityType) == true) kinds |= RowRuleKinds.DecidesWho;

        foreach (var rule in accessRules?.RulesFor(entityType, systemContext: false) ?? [])
        {
            if (rule.Predicates.Count > 0) kinds |= RowRuleKinds.Filter;
            if (Refines(rule)) kinds |= RowRuleKinds.Refinement;
            if (rule.DecidesWho && (rule.Predicates.Count > 0 || Refines(rule))) kinds |= RowRuleKinds.DecidesWho;
        }

        return kinds;
    }

    /// <summary>Whether a rule can still drop rows after the database answered.</summary>
    private static bool Refines(AccessRuleDeclaration rule) => rule.VisibleWith.Count > 0 || rule.Checks.Count > 0;

    /// <summary>The declared access rules that take part for this caller.</summary>
    private IReadOnlyList<AccessRuleDeclaration> AccessRulesFor(Type entityType, bool systemContext)
        => accessRules?.RulesFor(entityType, systemContext) ?? [];

    /// <summary>Whether anything at all still governs the type for background work.</summary>
    private bool GovernsTheSystem(Type entityType)
        => AccessRulesFor(entityType, systemContext: true).Count > 0;

    // Scoped to the type the request asked about: a reference or breadcrumb of another type
    // resolved in the same request sees live rows only.
    private SparkDeletedFilter DeletedFor(Type entityType) => requestState?.DeletedFor(entityType) ?? SparkDeletedFilter.Exclude;

    private AccessScopeContext CreateScopeContext(Type entityType, string action, bool systemContext, SparkDeletedFilter? deleted = null) => new()
    {
        EntityType = entityType,
        Action = action,
        Deleted = deleted ?? DeletedFor(entityType),
        IsSubQuery = requestState?.IsSubQuery ?? false,
        IsSystemContext = systemContext,
        User = httpContextAccessor?.HttpContext?.User,
    };

    private bool IsSystemContext => Abstractions.Authentication.SparkSystemContext.IsSystemContext(httpContextAccessor);

    public void ResetRequestFilterCache()
    {
        filterExpressionMemo.Clear();
        compiledFilterMemo.Clear();
        accessRules?.Reset();
    }

    public async Task<IReadOnlyList<object>> FilterAsync(
        ISparkSession session,
        IReadOnlyList<object> entities,
        Type entityType,
        Type resultType,
        string action,
        CancellationToken cancellationToken = default)
    {
        if (entities.Count == 0)
            return entities;

        // Null: nothing restricts this caller, an administrator say, even though the type declares a rule.
        var rule = await ResolveEffectiveRuleAsync(entityType, action);
        if (rule is null)
            return entities;

        var projecting = resultType != entityType;

        Func<object, object?>? idGetter = null;
        if (projecting)
        {
            var idProperty = resultType.GetCachedProperty("Id");
            if (idProperty is null || !idProperty.CanRead)
            {
                // A rule exists and there is no way to correlate the projected row back to the
                // document it came from. Nothing can be verified, so nothing is shown — the
                // alternative is disclosing every row of a type whose author asked for the
                // opposite. Loud and empty beats quiet and wrong.
                return [];
            }

            idGetter = AccessorCache.GetGetter(idProperty);
        }

        Dictionary<string, object>? baseDocuments = null;
        if (projecting)
        {
            var ids = entities
                .Select(e => idGetter!(e)?.ToString())
                .Where(id => !string.IsNullOrEmpty(id))
                .Cast<string>()
                .ToList();

            baseDocuments = await LoadBaseDocumentsAsync(session, entityType, ids, cancellationToken);
        }

        var subjects = new List<(object Entity, object Subject)>(entities.Count);
        foreach (var entity in entities)
        {
            var subject = entity;

            if (projecting)
            {
                var id = idGetter!(entity)?.ToString();
                if (string.IsNullOrEmpty(id))
                    continue;

                // The index can name a document that has since been deleted. Unverifiable, and the
                // row should not be on screen regardless.
                if (!baseDocuments!.TryGetValue(id, out var loaded) || loaded is null)
                    continue;

                subject = loaded;
            }

            subjects.Add((entity, subject));
        }

        var kept = new HashSet<object>(await rule([.. subjects.Select(s => s.Subject)]), ReferenceEqualityComparer.Instance);
        return [.. subjects.Where(s => kept.Contains(s.Subject)).Select(s => s.Entity)];
    }

    public async Task<RowFilterComposition> ComposeRowFilterAsync(object queryable, Type entityType, Type elementType, string action, CancellationToken cancellationToken = default)
    {
        // Whether a rule refines per row AFTER materialization. Carried on every branch
        // because it decides paging safety independently of whether the expression composed (#431).
        var systemContext = IsSystemContext;

        var refined = AccessRulesFor(entityType, systemContext).Any(Refines);

        // Same exemption as ResolveEffectiveRuleAsync: the system is not a viewer to scope rows for —
        // unless a rule holds for the system too (soft deletion hides rows from background work too).
        if (systemContext && !GovernsTheSystem(entityType))
            return new RowFilterComposition(queryable, RowFilterMode.SystemContext, refined);

        var filter = await GetFilterAsync(entityType, action, DeletedFor(entityType));
        if (filter is null)
            return new RowFilterComposition(queryable, RowFilterMode.NoRule, refined);

        // A constant predicate ("x => false" for a caller who may see nothing) needs no query
        // translation — and RavenDB's provider may not survive one. The compiled post-filter in
        // FilterAsync evaluates it in memory instead.
        if (filter.Body is ConstantExpression)
            return new RowFilterComposition(queryable, RowFilterMode.ConstantPredicate, refined);

        if (elementType != entityType)
        {
            // #285 (D2): the filter is written over the entity, but the query yields an index
            // projection. Rebind it onto the projection by member name; when every member it reads
            // is on the projection with the same type, it pushes down (spike S2: RavenDB filters the
            // index terms, paging and totals stay correct). FilterAsync still reloads the base
            // documents and re-judges them afterwards — the pushdown narrows what is read, it is
            // never the only gate.
            var rebound = RowFilterExpressions.Rebind(filter, elementType);
            if (rebound is not null)
            {
                if (announced.TryAdd((entityType, $"projection-pushdown:{elementType.Name}"), true))
                {
                    logger?.LogInformation(
                        "Row filter for {EntityType} composes into projection {ProjectionType} by member name.",
                        entityType.Name, elementType.Name);
                }
                return new RowFilterComposition(
                    ApplyWhere(queryable, elementType, rebound), RowFilterMode.PushedDownOntoProjection, refined);
            }

            // A member the filter reads is not on the projection. FilterAsync stays the gate (batched
            // base-document reload) — filtered, just not pushed down. Announced once so an
            // O(collection) query on a large type is visible.
            if (announced.TryAdd((entityType, $"fallback:{elementType.Name}"), true))
            {
                logger?.LogInformation(
                    "Row filter for {EntityType} cannot compose into projection {ProjectionType} (a member it "
                    + "reads is not on the projection); falling back to post-materialization filtering with a "
                    + "batched reload.",
                    entityType.Name, elementType.Name);
            }
            return new RowFilterComposition(queryable, RowFilterMode.ProjectionFallback, refined);
        }

        if (announced.TryAdd((entityType, "pushdown"), true))
        {
            logger?.LogInformation(
                "Row security for {EntityType}: filter expression composes into the database query{Refinement}.",
                entityType.Name,
                refined ? " with a per-row refinement (VisibleWith or Check)" : "");
        }

        return new RowFilterComposition(ApplyWhere(queryable, entityType, filter), RowFilterMode.PushedDown, refined);
    }

    private static object ApplyWhere(object queryable, Type elementType, LambdaExpression predicate)
    {
        var whereMethod = ReflectionCache.GetOrAdd<(string Op, Type Entity), MethodInfo>(
            ("RowSecurity.QueryableWhere", elementType),
            static k => typeof(Queryable).GetMethods()
                .First(m => m.Name == nameof(Queryable.Where)
                    && m.GetParameters().Length == 2
                    // Expression<Func<T,bool>>, not the indexed Expression<Func<T,int,bool>> overload.
                    && m.GetParameters()[1].ParameterType.GetGenericArguments()[0].GetGenericArguments().Length == 2)
                .MakeGenericMethod(k.Entity));

        return whereMethod.Invoke(null, [queryable, predicate])!;
    }

    public async Task RedactAsync(
        ISparkSession session,
        IReadOnlyList<(Abstractions.PersistentObject Po, object Row)> items,
        Type entityType,
        Type resultType,
        string action,
        CancellationToken cancellationToken = default)
    {
        if (items.Count == 0)
            return;

        // Sync and background work must see (and replicate) full values.
        if (!HidesAttributes(entityType))
            return;

        var projecting = resultType != entityType;

        Func<object, object?>? idGetter = null;
        Dictionary<string, object>? baseDocuments = null;
        if (projecting)
        {
            var idProperty = resultType.GetCachedProperty("Id");
            idGetter = idProperty is not null && idProperty.CanRead
                ? AccessorCache.GetGetter(idProperty)
                : null;

            var ids = idGetter is null
                ? []
                : items
                    .Select(i => idGetter(i.Row)?.ToString())
                    .Where(id => !string.IsNullOrEmpty(id))
                    .Cast<string>()
                    .ToList();

            // On the query paths FilterAsync already pulled these into the session, so this is
            // served from the identity map rather than costing a request.
            baseDocuments = await LoadBaseDocumentsAsync(session, entityType, ids, cancellationToken);
        }

        foreach (var (po, row) in items)
        {
            object? subject = row;
            if (projecting)
            {
                var id = idGetter?.Invoke(row)?.ToString();
                subject = !string.IsNullOrEmpty(id) && baseDocuments!.TryGetValue(id, out var loaded)
                    ? loaded
                    : null;

                if (subject is null)
                {
                    // The rule can't be asked without the document. Unverifiable is not shown.
                    foreach (var attribute in po.Attributes)
                        RedactAttribute(po, attribute.Name);
                    continue;
                }
            }

            var names = await GetProtectedAttributesAsync(entityType, action, subject);
            if (names is not { Count: > 0 })
                continue;

            foreach (var name in names)
                RedactAttribute(po, name);
        }
    }

    public bool HidesAttributes(Type entityType)
        => !IsSystemContext && AccessRulesFor(entityType, systemContext: false).Any(rule => rule.Hidden.Count > 0);

    public async Task<IReadOnlyCollection<string>?> GetProtectedAttributesAsync(Type entityType, string action, object entity)
    {
        if (accessRules is null || !HidesAttributes(entityType) || !entityType.IsInstanceOfType(entity))
            return null;

        var hidden = await accessRules.GetHiddenAsync(entity, CreateScopeContext(entityType, action, systemContext: false));
        return hidden.Count == 0 ? null : hidden;
    }

    /// <summary>
    /// Batch-loads the documents behind a page of projected rows, as <paramref name="entityType"/>.
    /// <para>
    /// The type argument is load-bearing, not cosmetic. Both row hooks are declared over the entity
    /// (<c>Expression&lt;Func&lt;TEntity, bool&gt;&gt;</c>, <c>GetProtectedAttributesAsync(string,
    /// TEntity)</c>) and both are invoked reflectively, so a value RavenDB materialized as something
    /// else fails the argument check before a single row is judged. Asking for <c>object</c> made
    /// that outcome depend on the stored document: RavenDB recovers the CLR type from
    /// <c>@Raven-Clr-Type</c> when it can, and falls back to a <c>JObject</c> when the metadata is
    /// absent or names a type this process cannot resolve — a raw put, a bulk insert, an import, an
    /// entity since moved between assemblies. Naming the declared type here removes that dependency
    /// rather than narrowing it (#281).
    /// </para>
    /// <para>
    /// It also primes the session's identity map with correctly-typed instances. The map returns a
    /// tracked entity regardless of what type a later load asks for, so the untyped loads that run
    /// after this one within a request — redaction, breadcrumb resolution — reuse these rather than
    /// re-deriving a type from metadata that may not resolve.
    /// </para>
    /// <para>
    /// One batched request, never one per row: the request session caps requests
    /// (MaxNumberOfRequestsPerSession, default 30), so a per-row load would throw past ~29 rows.
    /// Ids with no document are simply absent — callers treat unverifiable as not shown.
    /// </para>
    /// </summary>
    internal static async Task<Dictionary<string, object>> LoadBaseDocumentsAsync(
        ISparkSession session, Type entityType, IReadOnlyCollection<string> ids,
        CancellationToken cancellationToken = default)
    {
        // Same comparer RavenDB builds its own result with: document ids are case-insensitive, and
        // an index-projected Id can differ in case from the stored one.
        var baseDocuments = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        // A value object's persistent object is loaded from its owner: it has no document to read.
        if (ids.Count == 0 || !SparkStoredTypes.HasDocuments(entityType))
            return baseDocuments;

        foreach (var (id, document) in await session.LoadAsync(entityType, ids, cancellationToken))
        {
            if (document is not null)
                baseDocuments[id] = document;
        }

        return baseDocuments;
    }

    /// <summary>
    /// Redact = a plain empty value, indistinguishable from "no value" (PRD §5 Q14, contributions
    /// M2c-2b): the attribute stays, its flags stay exactly as the model sets them — no
    /// <c>IsVisible</c> flip, no marker — so its JSON is the JSON of a genuinely empty attribute and a
    /// caller cannot tell "protected on this row" from "empty on this row". Not omitted either: a
    /// per-row absence would itself be the signal. A dotted name reaches into an AsDetail attribute's
    /// embedded rows ("Jobs.Salary").
    /// </summary>
    internal static void RedactAttribute(Abstractions.PersistentObject po, string name)
    {
        var dot = name.IndexOf('.');
        if (dot < 0)
        {
            var attribute = po.Attributes.FirstOrDefault(a => a.Name == name);
            if (attribute is null)
                return;

            attribute.Value = null;
            attribute.Breadcrumb = null;
            attribute.Breadcrumbs = null;
            if (attribute is Abstractions.PersistentObjectAttributeAsDetail detail)
            {
                detail.Object = null;
                detail.Objects = detail.Objects is null ? null : [];
            }
            return;
        }

        var parent = po.Attributes.FirstOrDefault(a => a.Name == name[..dot]);
        if (parent is not Abstractions.PersistentObjectAttributeAsDetail asDetail)
            return;

        var childName = name[(dot + 1)..];
        if (asDetail.Object is not null)
            RedactAttribute(asDetail.Object, childName);
        foreach (var child in asDetail.Objects ?? [])
            RedactAttribute(child, childName);
    }

    /// <summary>
    /// The type's rule as one per-request filter over base entities, or null when nothing restricts
    /// this caller. It takes all rows at once and returns those that pass, in their own order, so a
    /// rule that needs other documents loads them in one request (#912, D18).
    /// </summary>
    private async Task<Func<IReadOnlyList<object>, Task<IReadOnlyList<object>>>?> ResolveEffectiveRuleAsync(
        Type entityType, string action, SparkDeletedFilter? deletedMode = null)
    {
        var deleted = deletedMode ?? DeletedFor(entityType);

        // The system acting — module sync under an mTLS principal, background work with no HTTP
        // request — is not a viewer, and row rules scope viewers. Type-level authorization
        // (security.json Module:* groups) still governs which types it may touch.
        // Only a rule that holds for the system too (AlsoForTheSystem) remains.
        var systemContext = IsSystemContext;
        if (systemContext && !GovernsTheSystem(entityType))
            return null;

        // A row that exists only inside another document follows its parent. On its own it is refused (#912, D5).
        if (!systemContext && coverage?.IsEmbeddedOnly(entityType) == true)
            return static _ => Task.FromResult<IReadOnlyList<object>>([]);

        var filter = await GetFilterAsync(entityType, action, deleted);
        var refines = AccessRulesFor(entityType, systemContext).Any(Refines);

        if (filter is null && !refines)
            return null;

        // Compiled once per (type, action) per request (memoized), because the expression captures
        // request-scoped state and cannot be cached across requests, but re-compiling it for every
        // row / every can-block action within one request is pure waste.
        var compiledFilter = GetCompiledFilter(entityType, action, deleted, filter);
        return async subjects =>
        {
            var passed = new List<object>(subjects.Count);
            foreach (var subject in subjects)
            {
                if (compiledFilter is null || (bool)compiledFilter.DynamicInvoke(subject)!)
                    passed.Add(subject);
            }

            return refines && passed.Count > 0
                ? await accessRules!.RefineAsync(this, passed, CreateScopeContext(entityType, action, systemContext, deleted))
                : passed;
        };
    }

    /// <summary>
    /// The filter for (type, action): every rule that takes part, joined by parameter rebinding and <c>AndAlso</c>
    /// (never <c>Expression.Invoke</c>, which RavenDB does not translate), constant-folded. Null when nothing restricts the
    /// caller. Memoized for the request, and concurrent awaiters share the one <see cref="Task"/>.
    /// </summary>
    private Task<LambdaExpression?> GetFilterAsync(Type entityType, string action, SparkDeletedFilter deleted)
    {
        var key = (entityType, action, deleted);
        if (!filterExpressionMemo.TryGetValue(key, out var task))
            filterExpressionMemo[key] = task = CombineAsync();
        return task;

        async Task<LambdaExpression?> CombineAsync()
        {
            if (accessRules is null)
                return null;
            var parts = await accessRules.GetFiltersAsync(CreateScopeContext(entityType, action, IsSystemContext, deleted));
            return parts.Count == 0 ? null : RowFilterExpressions.Combine(entityType, parts);
        }
    }

    /// <summary>The compiled filter delegate for this (type, action), memoized for the request so a
    /// detail read's Read/Edit/Delete checks and every row of a page reuse one compile.</summary>
    private Delegate? GetCompiledFilter(Type entityType, string action, SparkDeletedFilter deleted, LambdaExpression? filter)
    {
        if (filter is null)
            return null;

        var key = (entityType, action, deleted);
        if (!compiledFilterMemo.TryGetValue(key, out var compiled))
        {
            compiled = filter.Compile();
            compiledFilterMemo[key] = compiled;
        }
        return compiled;
    }
}

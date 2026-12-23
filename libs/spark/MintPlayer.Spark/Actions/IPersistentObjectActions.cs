using MintPlayer.Spark.Abstractions;
using System.Linq.Expressions;

namespace MintPlayer.Spark.Actions;

/// <summary>
/// Interface defining lifecycle hooks for entity-specific business logic.
/// Implement this interface to customize CRUD behavior for specific entity types.
/// </summary>
/// <typeparam name="T">The entity type</typeparam>
public interface IPersistentObjectActions<T> where T : class
{
    /// <summary>
    /// Called when a single object's page is loaded: id in, page out — what this method returns
    /// is what renders. <see cref="DefaultPersistentObjectActions{T}.OnLoadAsync"/> runs the
    /// entity pipeline (document load, collection guard, row security, breadcrumbs, mapping,
    /// redaction, etag); overrides typically call it and decorate the result. Returning null is
    /// "not found" — a 404 indistinguishable from a missing document.
    /// </summary>
    /// <param name="id">The requested object id, straight from the URL — untrusted.</param>
    /// <param name="parent">The object this load is nested under, when the client provided one;
    /// null for a top-level page load (the usual case).</param>
    /// <remarks>
    /// This is the only load hook. When the framework resolves several ids at once — a custom
    /// action's selection — it batches the work internally rather than calling this N times, but
    /// that is an optimization, not a second seam: an actions class that overrides this method
    /// still has it called per id, so an override can never be bypassed by a bulk path.
    /// </remarks>
    Task<PersistentObject?> OnLoadAsync(string id, PersistentObject? parent);

    /// <summary>
    /// Maps the posted object onto the entity a save writes: onto <paramref name="existing"/> (the
    /// stored entity, already hydrated) for an edit, or onto a new instance for a creation.
    /// </summary>
    /// <remarks>
    /// The only save seam on an Actions class (#482). The framework loads, calls this, runs the
    /// before-save interceptors (<c>IBeforeSave</c>), checks the row (WITH CHECK), writes with the expected
    /// change vector and commits; none of that can be skipped here. Validation, defaults, prompts and
    /// follow-ups belong in interceptors — <c>IBeforeSave&lt;T&gt;</c>, <c>IAfterSave&lt;T&gt;</c>,
    /// <c>IBeforeDelete&lt;T&gt;</c>, <c>IAfterDelete&lt;T&gt;</c> — registered with <c>spark.AddInterceptor</c>.
    /// </remarks>
    /// <param name="obj">The posted object, minus every attribute the caller may not write.</param>
    /// <param name="existing">The stored entity for an edit; null for a creation.</param>
    /// <returns>The entity to write: <paramref name="existing"/> itself for an edit.</returns>
    Task<T> MapAsync(PersistentObject obj, T? existing);

    /// <summary>
    /// Called when the value of an attribute declaring <c>"triggersRefresh": "Auto"</c> (or any other
    /// trigger but <c>"None"</c>) changes, so the
    /// form can be reshaped in response. Mutate <c>args.PersistentObject</c>: toggle
    /// <see cref="PersistentObjectAttribute.IsRequired"/>,
    /// <see cref="PersistentObjectAttribute.IsReadOnly"/> and
    /// <see cref="PersistentObjectAttribute.ShowedOn"/>, rewrite
    /// <see cref="PersistentObjectAttribute.Rules"/>, replace an attribute's selectable options, or
    /// set a dependent value.
    /// <para>
    /// ⚠️ <b>Establish the complete presentation state on every call.</b> Each invocation is handed a
    /// freshly scaffolded object, never the result of the last one, so a handler that applies only
    /// the delta it cares about silently loses every rule and flag it set previously.
    /// </para>
    /// <para>
    /// ⚠️ <b>No side effects.</b> Spark also runs this while validating a save, so the rules it
    /// establishes are enforced whether or not the client ever asked for a refresh.
    /// </para>
    /// </summary>
    Task OnRefreshAsync(SparkRefreshArgs args);

    /// <summary>
    /// Called when a new object of this type is constructed, before the client ever sees it — for a
    /// standalone New and for a row added to an <c>AsDetail</c> collection alike. Mutate
    /// <c>args.PersistentObject</c> to give the object the shape it should start life with:
    /// default a date to now, copy a value down from the parent, preselect an option, hide or
    /// reveal attributes depending on whether there is a parent at all.
    /// <para>
    /// ⚠️ <b>Use <see cref="PersistentObjectAttribute.SetOriginalValue{TValue}"/> for defaults</b>,
    /// not <see cref="PersistentObjectAttribute.SetValue{TValue}"/>. The latter marks the attribute
    /// changed, which makes the object dirty before the user has typed anything — so adding a row
    /// and abandoning it leaves the parent falsely modified.
    /// </para>
    /// <para>
    /// ⚠️ <b>Construction is not persistence.</b> Nothing is written here and the object may never
    /// be saved. For an <c>AsDetail</c> row the parent owns the save, which is what
    /// <see cref="SparkNewArgs.AsDetailParent"/> signals.
    /// </para>
    /// </summary>
    /// <remarks>
    /// A default implementation, for the same reason as <see cref="OnQueryAsync"/>: most types have
    /// no defaults to set, and adding a required member would break every hand-written implementer.
    /// </remarks>
    Task OnNewAsync(SparkNewArgs args) => Task.CompletedTask;

    /// <summary>
    /// Called when a row of this type is removed from a parent's <c>AsDetail</c> collection, before
    /// the client splices it out — to react, or to refuse by throwing
    /// <see cref="Abstractions.SparkValidationException"/> with a message the user can read.
    /// <para>
    /// ⚠️ <b>Removal is not deletion.</b> Nothing is written here either. The row leaves the
    /// database only when the parent is saved, so a hook that needs to record something records it
    /// from a before-save interceptor (<c>IBeforeSave</c>) of the parent.
    /// </para>
    /// <para>
    /// ⚠️ <b>A refusal here is an affordance, not enforcement.</b> It stops a cooperating client; it
    /// cannot stop one that never calls the endpoint and submits the parent with the row already
    /// gone. The save path's unconditional per-row <c>Delete/{RowType}</c> check is what stops that
    /// one. See <see cref="SparkDeleteRowArgs"/> for the full argument.
    /// </para>
    /// </summary>
    /// <remarks>
    /// A default implementation, for the same reason as <see cref="OnNewAsync"/>.
    /// <para>
    /// Named <c>OnDeleteRowAsync</c>, not <c>OnDeleteAsync</c>, deliberately: a row removal is not a
    /// document delete. Deleting documents is the framework's (#482); an interceptor for it is an
    /// <c>IBeforeDelete</c>/<c>IAfterDelete</c>, which a removed AsDetail row never reaches.
    /// </para>
    /// </remarks>
    Task OnDeleteRowAsync(SparkDeleteRowArgs args) => Task.CompletedTask;

    // Which rows and attributes a caller reaches is not an Actions class's business: it is declared in the application's
    // SparkAccessRules class (#912), and ISparkRowRule<T> asks it from other code.

    /// <summary>
    /// Called when a query of this type is about to run, before its source is built and before any
    /// row exists. What remains for it is raising a retry prompt; withholding actions moved to
    /// <see cref="OnDisableActionsAsync(Abstractions.IDisablable, DisableActionsContext)"/> (#460, D13),
    /// which is also enforced at submit.
    /// <para>
    /// <b>Do not filter rows here.</b> There is nothing in scope to filter: the hook runs before the
    /// queryable is built, deliberately, so that "scope the rows here" cannot be expressed at all.
    /// Row scoping belongs in the access rules (<see cref="Abstractions.Authorization.SparkAccessRules"/>), which the framework applies to the
    /// list, the detail page, edit, delete and streaming from one declaration — a filter written
    /// here would guard the list only, and every other path would silently open.
    /// </para>
    /// <para>
    /// <see cref="Queries.SparkQueryContext.Parent"/> is non-<see langword="null"/> when the query is
    /// running as a sub-query on a parent's detail page, and <see langword="null"/> when it is a
    /// query page. That is the whole intent signal; a standalone page and a custom-action selection
    /// re-run are deliberately indistinguishable here.
    /// </para>
    /// <para>
    /// Not called for streaming queries: they never enter the paged executor, and a streamed batch
    /// has no field to carry the answer.
    /// </para>
    /// </summary>
    /// <remarks>
    /// A default implementation, so the member can be on the interface without breaking every
    /// hand-written implementer — most types never withhold an action, and the framework invokes
    /// this reflectively on the concrete type, so a class that does not declare it is simply never
    /// called rather than dispatching here.
    /// </remarks>
    Task OnQueryAsync(Queries.SparkQueryContext context) => Task.CompletedTask;

    /// <summary>
    /// The single source of truth for which actions are disabled (#460, D13). Withhold actions on
    /// <paramref name="target"/> with <see cref="Abstractions.IDisablable.DisableActions"/>.
    /// <para>
    /// The framework calls this <b>at load</b> — a detail page (<paramref name="context"/> target kind
    /// <see cref="DisableActionsTargetKind.PersistentObject"/>) and a query execution
    /// (<see cref="DisableActionsTargetKind.Query"/>) — and returns the answer as
    /// <c>DisabledActions</c>; and again <b>at submit</b>, for every action: an update
    /// (<c>Edit</c>), a delete, a create (<c>New</c>), and a custom action — for which it evaluates
    /// the object the action runs on, the query it was invoked from and each selected row, and takes
    /// the union. A disabled action is refused with <c>403</c> naming the action, and only after the
    /// row gate passed: a row the caller may not see is still a <c>404</c>.
    /// </para>
    /// <para>
    /// The two read actions are refused at load, because loading is their submit: <c>Read</c> withheld
    /// on a <see cref="DisableActionsTargetKind.PersistentObject"/> target refuses the detail load, and
    /// <c>Query</c> withheld on a <see cref="DisableActionsTargetKind.Query"/> target refuses the
    /// execution and its distinct values. Both answer as a missing object or query does (404, or the
    /// uniform 401 for an anonymous caller), never 403, so a withheld read confirms nothing. Rows a
    /// query lists are not judged by <c>Read</c>: scope rows and hide attributes in the access rules
    /// (<see cref="Abstractions.Authorization.SparkAccessRules"/>).
    /// </para>
    /// <para>
    /// <b>Narrowing only.</b> Withholding never grants: <c>security.json</c> (the type right, the
    /// attribute rights) and the row rule are checked first, and this hook can only take an action
    /// away from a caller who already holds it.
    /// </para>
    /// <para>
    /// The answer must depend only on the entity, the user and stored state — see
    /// <see cref="DisableActionsContext"/>. Not asked at submit in the system context (module
    /// sync, background work), where no user is submitting anything.
    /// </para>
    /// </summary>
    /// <remarks>
    /// A default implementation, so hand-written implementers of this interface keep compiling. The
    /// framework calls the batched form below, whose default calls this once per target.
    /// </remarks>
    Task OnDisableActionsAsync(Abstractions.IDisablable target, DisableActionsContext context) => Task.CompletedTask;

    /// <summary>
    /// The batched form of <see cref="OnDisableActionsAsync(Abstractions.IDisablable, DisableActionsContext)"/>:
    /// every target the framework evaluates for one request, in one call — the object a custom action
    /// runs on, its query and every selected row. Override it to answer a large selection with one
    /// round-trip instead of one per row; the default calls the single form once per item, in order.
    /// </summary>
    async Task OnDisableActionsAsync(IReadOnlyList<DisableActionsItem> items)
    {
        foreach (var item in items)
            await OnDisableActionsAsync(item.Target, item.Context);
    }
}

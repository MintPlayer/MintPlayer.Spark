using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;
using System.Collections;
using System.Text.Json;

namespace MintPlayer.Spark.Services;

/// <summary>
/// Binds every reference id a save writes to the collection its <c>[Reference]</c> declares (#251).
/// </summary>
/// <remarks>
/// <para>
/// A reference value is a bare id string, taken from the caller. RavenDB's typed load does not check
/// the collection, so a <c>Person</c>-typed <c>Driver</c> holding <c>accounts/1</c> later read that
/// account <i>as a person</i>. The breadcrumb resolver drops such a target on read; this is the write
/// half, so the value cannot be stored at all.
/// </para>
/// <para>
/// <b>Rejected:</b> an id that names no document in the target collection — a foreign document and a
/// missing one alike, with one message that names neither the id nor what was found. Rejecting only
/// foreign documents would make the answer an existence oracle for any document id in the database
/// (owner, 2026-11-09).
/// </para>
/// <para>
/// <b>Rejected alike:</b> a row the caller may neither see in a list nor open (#912, D13), in the same words as a missing one.
/// The rows are judged as they were loaded here, so it costs no request. Background work and modules are no viewer and skip it.
/// </para>
/// <para>
/// <b>Judged:</b> only ids the save newly writes. An id the stored row already holds for the same
/// target type passes untouched, so a row with a legacy dangling reference stays editable. References
/// inside AsDetail rows are judged the same way; the error names the top-level attribute.
/// </para>
/// <para>
/// <b>Not judged:</b> a target with no documents of its own — a type with no C# class or a
/// <c>[ValueObject]</c> (reference add-new PRD D10), whose key lives only in the owner's value — and an
/// attribute the caller may not write (its kept value is the stored one).
/// </para>
/// <para>
/// The check reads each candidate's <c>@collection</c> from an <b>untyped</b> load in a side session.
/// A typed load would deserialize a foreign document into the target type (and can throw on a field of
/// another shape); an untyped one materializes it as itself, or as a JObject when its
/// <c>@Raven-Clr-Type</c> is stale, which still carries the metadata. A document in the target
/// collection passes whatever its CLR type metadata says; one in another collection passes only as a
/// genuine subtype of the target, stored in that subtype's own collection. A store with a table per type
/// loads from the target's table instead (<see cref="ISparkSession.LoadReferencedAsync"/>), since its keys
/// are unique per table only.
/// </para>
/// </remarks>
internal interface IReferenceTargetValidation
{
    /// <summary>Throws <see cref="SparkSaveValidationException"/> naming every attribute whose new reference id is not a valid target.</summary>
    Task EnsureValidAsync(
        PersistentObject shielded, EntityTypeDefinition definition, object? stored, IReadOnlySet<string> unwritable,
        CancellationToken cancellationToken = default);
}

[Register(typeof(IReferenceTargetValidation), ServiceLifetime.Scoped)]
internal sealed partial class ReferenceTargetValidation : IReferenceTargetValidation
{
    [Inject] private readonly ISparkStore store;
    [Inject] private readonly ISparkSession requestSession;
    [Inject] private readonly IModelLoader modelLoader;
    [Inject] private readonly ISparkTypeResolver typeResolver;
    [Inject] private readonly IRowSecurity rowSecurity;
    [Inject] private readonly IPermissionService permissionService;
    [Inject] private readonly Microsoft.AspNetCore.Http.IHttpContextAccessor? httpContextAccessor;

    public async Task EnsureValidAsync(
        PersistentObject shielded, EntityTypeDefinition definition, object? stored, IReadOnlySet<string> unwritable,
        CancellationToken cancellationToken = default)
    {
        // (top-level attribute, target type, id) for every id the posted object holds.
        var posted = new List<(string Attribute, Type Target, string Id)>();
        foreach (var attribute in definition.Attributes)
        {
            if (attribute.IsReadOnly || unwritable.Contains(attribute.Name))
                continue;
            var value = shielded.Attributes.FirstOrDefault(a => a.Name == attribute.Name);
            if (value is not null)
                CollectPosted(attribute.Name, attribute, value, posted);
        }
        if (posted.Count == 0)
            return;

        // What the stored row already holds, per target type: those ids are not the caller's new claim.
        var kept = new HashSet<(Type, string)>(KeyComparer.Instance);
        if (stored is not null)
            CollectStored(stored, definition, kept);

        var candidates = posted.Where(p => !kept.Contains((p.Target, p.Id))).ToList();
        if (candidates.Count == 0)
            return;

        // A target the request session already tracks — loaded, or stored by this request and not yet
        // committed (an Actions class creating the person and then the car, a write batch) — is judged
        // from that session, without a server call. Everything else from a side session, so nothing
        // this check loads (a foreign document, a stale-typed JObject) ends up tracked in the request.
        // The load names the target (#536 M9b): RavenDB and memory look an id up in every collection, but a
        // store with a table per type keys its rows per table, so it can only look in the target's.
        var found = new Dictionary<(Type, string), (object Doc, ISparkSession Session)>(KeyComparer.Instance);
        using var sideSession = store.OpenSession();
        foreach (var group in candidates.GroupBy(c => c.Target))
        {
            var target = group.Key;
            var ids = group.Select(c => c.Id).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            await LoadIntoAsync(requestSession, target, ids.Where(requestSession.IsLoaded).ToList(), found, cancellationToken);
            await LoadIntoAsync(sideSession, target, ids.Where(id => !found.ContainsKey((target, id))).ToList(), found, cancellationToken);
        }

        foreach (var key in found.Where(f => !IsInTargetCollection(f.Value.Session, f.Value.Doc, f.Key.Item1)).Select(f => f.Key).ToList())
            found.Remove(key);
        var visible = await VisibleAsync(found, cancellationToken);

        var result = new ValidationResult();
        foreach (var (attributeName, target, id) in candidates)
        {
            if (visible.Contains((target, id)))
                continue;
            if (result.Errors.Any(e => e.AttributeName == attributeName))
                continue;
            result.Errors.Add(new ValidationError
            {
                AttributeName = attributeName,
                RuleType = "referenceTarget",
                ErrorMessage = TranslatedString.Create(
                    $"{attributeName} refers to a record that does not exist.",
                    $"{attributeName} fait référence à un enregistrement qui n'existe pas.",
                    $"{attributeName} verwijst naar een record dat niet bestaat."),
            });
        }

        if (!result.IsValid)
            throw new SparkSaveValidationException(result);
    }

    /// <summary>The ids of found rows that the caller may see in a list or open: the type right and the row rule, for one of the two.</summary>
    private async Task<HashSet<(Type, string)>> VisibleAsync(
        Dictionary<(Type, string), (object Doc, ISparkSession Session)> found, CancellationToken cancellationToken)
    {
        if (Abstractions.Authentication.SparkSystemContext.IsSystemContext(httpContextAccessor))
            return [.. found.Keys];

        // The untyped load gives a JObject when the stored CLR type no longer resolves. A rule needs the typed row, so only
        // such rows are loaded again, together.
        var rows = found.Where(f => f.Key.Item1.IsInstanceOfType(f.Value.Doc)).Select(f => (f.Key, Row: f.Value.Doc)).ToList();
        foreach (var untyped in found.Where(f => !f.Key.Item1.IsInstanceOfType(f.Value.Doc)).GroupBy(f => f.Key.Item1))
        {
            using var typed = store.OpenSession();
            foreach (var (id, row) in await typed.LoadAsync(untyped.Key, untyped.Select(f => f.Key.Item2), cancellationToken))
                if (row is not null) rows.Add(((untyped.Key, id), row));
        }

        var visible = new HashSet<(Type, string)>(KeyComparer.Instance);
        // By its own type: a subtype behind a base-typed reference has its own rights and rules.
        foreach (var group in rows.GroupBy(r => r.Row.GetType()))
        {
            var definition = modelLoader.GetEntityTypeByClrType(group.Key.FullName ?? group.Key.Name)
                ?? modelLoader.GetEntityTypeByClrType(group.First().Key.Item1.FullName ?? group.First().Key.Item1.Name);
            if (definition is null)
                continue;
            foreach (var action in new[] { SparkCoreActions.Query, SparkCoreActions.Read })
            {
                var open = group.Where(r => !visible.Contains(r.Key)).ToList();
                if (open.Count == 0 || !await permissionService.IsAllowedAsync(action, definition.Name, cancellationToken))
                    continue;
                // Deleted rows too: a save asks for no deleted rows, but a caller who may see them may link to one.
                var kept = new HashSet<object>(
                    await rowSecurity.FilterLoadedAsync(group.Key, action, [.. open.Select(r => r.Row)], SparkDeletedFilter.Include),
                    ReferenceEqualityComparer.Instance);
                visible.UnionWith(open.Where(r => kept.Contains(r.Row)).Select(r => r.Key));
            }
        }

        return visible;
    }

    private static async Task LoadIntoAsync(
        ISparkSession session, Type target, List<string> ids,
        Dictionary<(Type, string), (object Doc, ISparkSession Session)> found, CancellationToken cancellationToken)
    {
        if (ids.Count == 0)
            return;
        foreach (var (id, doc) in await session.LoadReferencedAsync(target, ids, cancellationToken))
            if (doc is not null)
                found[(target, id)] = (doc, session);
    }

    private bool IsInTargetCollection(ISparkSession session, object doc, Type target)
    {
        if (session.GetStoredCollectionName(doc) is not { Length: > 0 } actual)
            return false;

        if (string.Equals(actual, store.GetCollectionName(target), StringComparison.Ordinal))
            return true;

        // A genuine subtype behind a base-typed edge lives in its own collection.
        var docType = doc.GetType();
        return docType != target
            && target.IsAssignableFrom(docType)
            && string.Equals(actual, store.GetCollectionName(docType), StringComparison.Ordinal);
    }

    /// <summary>The CLR type a reference attribute's ids must be documents of; null when it has no documents to check.</summary>
    private Type? StoredTargetType(EntityAttributeDefinition attribute)
    {
        if (attribute.DataType != "Reference" || string.IsNullOrEmpty(attribute.ReferenceType))
            return null;
        var target = typeResolver.Resolve(attribute.ReferenceType);
        return target is null || Abstractions.Model.SparkValueObjects.IsKeyed(target) ? null : target;
    }

    private EntityTypeDefinition? AsDetailDefinition(EntityAttributeDefinition attribute)
        => attribute.DataType == "AsDetail" && !string.IsNullOrEmpty(attribute.AsDetailType)
            ? modelLoader.GetEntityTypeByClrType(attribute.AsDetailType)
            : null;

    private void CollectPosted(
        string topLevel, EntityAttributeDefinition attribute, PersistentObjectAttribute value,
        List<(string, Type, string)> into)
    {
        if (StoredTargetType(attribute) is { } target)
        {
            foreach (var id in ExtractIds(value.Value))
                into.Add((topLevel, target, id));
            return;
        }

        if (value is not PersistentObjectAttributeAsDetail asDetail || AsDetailDefinition(attribute) is not { } childDef)
            return;
        IEnumerable<PersistentObject> rows = asDetail.IsArray
            ? asDetail.Objects ?? []
            : asDetail.Object is { } single ? [single] : [];
        foreach (var row in rows)
            foreach (var childAttribute in childDef.Attributes)
            {
                if (childAttribute.IsReadOnly)
                    continue;
                if (row.Attributes.FirstOrDefault(a => a.Name == childAttribute.Name) is { } childValue)
                    CollectPosted(topLevel, childAttribute, childValue, into);
            }
    }

    private void CollectStored(object entity, EntityTypeDefinition definition, HashSet<(Type, string)> into)
    {
        foreach (var attribute in definition.Attributes)
        {
            var property = entity.GetType().GetCachedProperty(attribute.Name);
            if (property is null || !property.CanRead)
                continue;
            var value = AccessorCache.GetGetter(property)(entity);

            if (StoredTargetType(attribute) is { } target)
            {
                foreach (var id in ExtractIds(value))
                    into.Add((target, id));
                continue;
            }

            if (AsDetailDefinition(attribute) is not { } childDef)
                continue;
            switch (value)
            {
                case null or string:
                    break;
                case IEnumerable rows:
                    foreach (var row in rows)
                        if (row is not null) CollectStored(row, childDef, into);
                    break;
                default:
                    CollectStored(value, childDef, into);
                    break;
            }
        }
    }

    /// <summary>The ids a reference value holds: one string, a JSON string or array, or a collection.</summary>
    private static IEnumerable<string> ExtractIds(object? value)
    {
        switch (value)
        {
            case null:
                yield break;
            case string s:
                if (!string.IsNullOrEmpty(s)) yield return s;
                yield break;
            case JsonElement { ValueKind: JsonValueKind.String } je:
                if (je.GetString() is { Length: > 0 } single) yield return single;
                yield break;
            case JsonElement { ValueKind: JsonValueKind.Array } array:
                foreach (var item in array.EnumerateArray())
                    if (item.ValueKind == JsonValueKind.String && item.GetString() is { Length: > 0 } id)
                        yield return id;
                yield break;
            case JsonElement:
                yield break;
            case ISparkId typed:
                // A stored typed id (#536 D23), which the default case below took for an entity and found no Id on.
                if (!typed.IsEmpty) yield return typed.Value;
                yield break;
            case IEnumerable items:
                foreach (var item in items)
                    if (item?.ToString() is { Length: > 0 } id)
                        yield return id;
                yield break;
            default:
                // A complex-typed reference property holds the referenced entity itself; its id is the value.
                var idProperty = value.GetType().GetCachedProperty("Id");
                if (idProperty is not null && AccessorCache.GetGetter(idProperty)(value)?.ToString() is { Length: > 0 } entityId)
                    yield return entityId;
                yield break;
        }
    }

    /// <summary>Document ids are case-insensitive; the type half compares by identity.</summary>
    private sealed class KeyComparer : IEqualityComparer<(Type, string)>
    {
        public static readonly KeyComparer Instance = new();
        public bool Equals((Type, string) x, (Type, string) y)
            => x.Item1 == y.Item1 && StringComparer.OrdinalIgnoreCase.Equals(x.Item2, y.Item2);
        public int GetHashCode((Type, string) obj)
            => HashCode.Combine(obj.Item1, StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Item2));
    }
}

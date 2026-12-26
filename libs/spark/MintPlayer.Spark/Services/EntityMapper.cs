using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Services.Breadcrumb;
using MintPlayer.Spark.Abstractions.Storage;
using System.Drawing;
using System.Globalization;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

namespace MintPlayer.Spark.Services;

public interface IEntityMapper
{
    /// <summary>
    /// A new entity from <paramref name="persistentObject"/>'s values, for inspection (a probe). File
    /// attributes (#700) are left unset, because claiming an upload needs a session: a save creates
    /// through <see cref="ToEntityAsync"/>.
    /// </summary>
    object ToEntity(PersistentObject persistentObject);
    /// <inheritdoc cref="ToEntity(PersistentObject)"/>
    T ToEntity<T>(PersistentObject persistentObject) where T : class;

    /// <summary>
    /// A new entity from <paramref name="persistentObject"/>'s values, for a save: references resolve
    /// through <paramref name="session"/>, and file attributes claim their uploads (#700).
    /// </summary>
    Task<object> ToEntityAsync(PersistentObject persistentObject, ISparkSession session, CancellationToken cancellationToken = default);

    /// <summary>
    /// Scaffolds a blank PersistentObject from the schema named <paramref name="name"/>:
    /// every declared attribute is created with full metadata (DataType, Label, Rules,
    /// Renderer, ShowedOn, Order, Group, IsRequired/Visible/ReadOnly/Array, Query),
    /// Value = null, Parent set. Throws <see cref="KeyNotFoundException"/> on unknown
    /// or ambiguous name.
    /// </summary>
    /// <remarks>
    /// Every construction here is <b>for the current caller and <paramref name="verb"/></b> (D13a): the
    /// static attribute rights are applied before anything else sees the object — see
    /// <see cref="IManager.GetPersistentObjectAsync(string, string, CancellationToken)"/> for the verbs.
    /// Outside a request the caller is the system and nothing is removed. Whole objects for system
    /// work come from <see cref="AsSystem"/>.
    /// </remarks>
    Task<PersistentObject> GetPersistentObjectAsync(
        string name, string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default);

    /// <summary>
    /// Scaffolds a blank PersistentObject by ObjectTypeId. Preferred over the name
    /// overload for apps that declare entities across multiple database schemas,
    /// since IDs are unambiguous by construction.
    /// </summary>
    Task<PersistentObject> GetPersistentObjectAsync(
        Guid id, string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default);

    /// <summary>
    /// Scaffolds a blank PersistentObject for <typeparamref name="T"/>, resolving the
    /// ObjectTypeId via <see cref="IModelLoader.GetEntityTypeByClrType"/>. Throws
    /// <see cref="KeyNotFoundException"/> when no entity type is registered under
    /// <c>typeof(T).FullName</c>.
    /// </summary>
    Task<PersistentObject> GetPersistentObjectAsync<T>(
        string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default) where T : class;

    /// <summary>
    /// The elevated construction (D13a): the same objects, whole. ⚠️ Not a presentation — see
    /// <see cref="IManager.AsSystem"/>.
    /// </summary>
    ISystemEntityMapper AsSystem();

    /// <summary>
    /// Fills <paramref name="po"/> with values reflected from <paramref name="entity"/>:
    /// Id / Name / Breadcrumb on the PO itself, and Value on every attribute that has
    /// a matching public readable property. Applies enum→string, <see cref="System.Drawing.Color"/>→
    /// <c>#RRGGBB</c> hex, and AsDetail→dictionary conversions. When
    /// <paramref name="breadcrumbs"/> is supplied, the PO's Name/Breadcrumb and each Reference
    /// attribute's Breadcrumb(s) are filled by id lookup from the pre-resolved result (see
    /// <see cref="Breadcrumb.IBreadcrumbResolver"/>). Attributes whose name has no
    /// matching property on the entity are left with Value = null (Vidyano parity);
    /// attributes whose name contains '.' are skipped.
    /// </summary>
    void PopulateAttributeValues(PersistentObject po, object entity, BreadcrumbResult? breadcrumbs = null);

    /// <summary>
    /// Typed convenience overload of
    /// <see cref="PopulateAttributeValues(PersistentObject, object, BreadcrumbResult?)"/>.
    /// </summary>
    void PopulateAttributeValues<T>(PersistentObject po, T entity, BreadcrumbResult? breadcrumbs = null) where T : class;

    /// <summary>
    /// <see cref="GetPersistentObjectAsync(Guid, string, CancellationToken)"/> filled by
    /// <see cref="PopulateAttributeValues"/>, for the current caller and <paramref name="verb"/>. The
    /// row gate passes its own verb (<c>Query</c> for grid rows).
    /// </summary>
    Task<PersistentObject> ToPersistentObjectAsync(
        object entity, Guid objectTypeId, BreadcrumbResult? breadcrumbs = null,
        string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default);

    /// <summary>
    /// Typed convenience overload that derives the ObjectTypeId from
    /// <c>typeof(T).FullName</c> via <see cref="IModelLoader.GetEntityTypeByClrType"/>.
    /// Throws <see cref="KeyNotFoundException"/> when no entity type is registered
    /// for the CLR type.
    /// </summary>
    Task<PersistentObject> ToPersistentObjectAsync<T>(
        T entity, BreadcrumbResult? breadcrumbs = null,
        string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default) where T : class;

    /// <summary>
    /// Populates <paramref name="entity"/> in-place from <paramref name="po"/>'s attribute
    /// values. Entity properties whose name is absent from the PO's attributes are left
    /// untouched — which is what enables PATCH-style updates (load-existing then merge
    /// incoming values; fields not on the PO survive).
    /// <list type="bullet">
    ///   <item>Dot-notation attribute names are skipped (reserved for nested AsDetail).</item>
    ///   <item><see cref="TranslatedString"/> properties merge per-language — languages on
    ///   the existing entity but absent from the incoming dict survive.</item>
    ///   <item>Reference attributes whose CLR property targets a complex entity type are
    ///   resolved via <paramref name="session"/>.LoadAsync. String-typed reference properties
    ///   get the refId written through directly (no resolution required).</item>
    ///   <item>Guid / DateTime / DateOnly / Color / enum coercion via the canonical path.</item>
    /// </list>
    /// </summary>
    Task PopulateObjectValuesAsync(PersistentObject po, object entity,
        ISparkSession? session = null, CancellationToken cancellationToken = default);

    /// <summary>
    /// Sync counterpart of <see cref="PopulateObjectValuesAsync"/>. Uses
    /// <paramref name="includedDocuments"/> (same pre-load shape as the forward path) to
    /// resolve complex-typed Reference attributes. Throws <see cref="InvalidOperationException"/>
    /// when a Reference attribute targets a complex-typed CLR property and the referenced
    /// document is not present in the dict — failing loud avoids silent data loss.
    /// String-typed reference properties need no resolution and always work here.
    /// </summary>
    void PopulateObjectValues(PersistentObject po, object entity,
        Dictionary<string, object>? includedDocuments = null);
}

/// <summary>
/// <see cref="IEntityMapper.AsSystem"/>: the construction paths, whole (D13a). For the system work S5
/// lists — replication (<see cref="SyncActionHandler"/>), the stored values save validation hands a
/// refresh hook, the effective object of a refresh or save — and for code that maps without rendering.
/// </summary>
public interface ISystemEntityMapper : ISystemManager
{
    /// <summary>As <see cref="IEntityMapper.ToPersistentObjectAsync(object, Guid, BreadcrumbResult?, string, CancellationToken)"/>, whole.</summary>
    PersistentObject ToPersistentObject(object entity, Guid objectTypeId, BreadcrumbResult? breadcrumbs = null);

    /// <summary>As <see cref="IEntityMapper.ToPersistentObjectAsync{T}(T, BreadcrumbResult?, string, CancellationToken)"/>, whole.</summary>
    PersistentObject ToPersistentObject<T>(T entity, BreadcrumbResult? breadcrumbs = null) where T : class;
}

[Register(typeof(IEntityMapper), ServiceLifetime.Scoped)]
internal partial class EntityMapper : IEntityMapper
{
    [Inject] private readonly IModelLoader modelLoader;
    // Optional so the many test sites that construct `new EntityMapper(modelLoader)` keep compiling
    // (the source generator gives a nullable [Inject] field a `= null` default). Only used to read
    // the configured breadcrumb reference separator when rendering an embedded row's own breadcrumb.
    [Inject] private readonly Configuration.SparkOptions? options;
    // Optional for the same test-construction reason; falls back to a stateless default so the
    // reference collection guard (security sweep C2) runs regardless of how the mapper was built.
    [Inject] private readonly ICollectionGuard? collectionGuard;
    // Enforces the row-level New/Edit/Delete rights of an AsDetail element type. Optional for the
    // same test-construction reason as the two above; when absent, row enforcement does not run.
    //
    // That fallback is narrower than it looks: PopulateObjectValuesAsync has exactly one production
    // caller -- the save path in DefaultPersistentObjectActions -- and there the mapper always comes
    // from DI, where IPermissionService is a core registration. A null here means the mapper was
    // built by hand, which only test code does.
    [Inject] private readonly Abstractions.Authorization.IPermissionService? permissionService;
    // Tells the user when a row was restored rather than saved. Optional for the same reason.
    [Inject] private readonly Abstractions.ClientOperations.IClientAccessor? clientAccessor;
    // The Files plugin's claim logic (#700). Null without spark.AddFiles(); a model with a stored-file
    // attribute is then refused at startup (SparkFileAttributeStartupCheck), and a save that reaches a
    // file attribute anyway (a hand-built mapper) throws rather than copying the client's value.
    [Inject] private readonly ISparkFileValueHandler? fileValueHandler;

    private static readonly ICollectionGuard DefaultCollectionGuard = new CollectionGuard();
    private static readonly IReadOnlySet<string> NoTokens = new HashSet<string>();

    public T ToEntity<T>(PersistentObject persistentObject) where T : class
        => (T)ToEntity(persistentObject);

    public object ToEntity(PersistentObject persistentObject)
    {
        var entityTypeDefinition = modelLoader.GetEntityType(persistentObject.ObjectTypeId)
            ?? throw new InvalidOperationException($"Could not find EntityType with ID '{persistentObject.ObjectTypeId}'");

        var entityType = SparkTypeResolver.ResolveClrType(entityTypeDefinition.ClrType)
            ?? throw new InvalidOperationException($"Could not resolve type '{entityTypeDefinition.ClrType}'");

        var entity = Activator.CreateInstance(entityType)
            ?? throw new InvalidOperationException($"Could not create instance of type '{entityTypeDefinition.ClrType}'");

        // Route through the shared population so AsDetail attributes recurse into nested
        // CLR instances and scalar attributes go through the canonical coercion path.
        // With includedDocuments=null it throws on complex-typed Reference attributes —
        // callers in that shape need the async overload.
        //
        // File attributes (#700) are left unset: claiming an upload needs a session, and this
        // conversion is a probe (the natural-id collision check), not a save. The save path
        // creates through ToEntityAsync, which claims.
        PopulateObjectValuesCore(persistentObject, entity, includedDocuments: null, skipFiles: true);
        return entity;
    }

    public async Task<object> ToEntityAsync(PersistentObject persistentObject, ISparkSession session, CancellationToken cancellationToken = default)
    {
        var entityTypeDefinition = modelLoader.GetEntityType(persistentObject.ObjectTypeId)
            ?? throw new InvalidOperationException($"Could not find EntityType with ID '{persistentObject.ObjectTypeId}'");

        var entityType = SparkTypeResolver.ResolveClrType(entityTypeDefinition.ClrType)
            ?? throw new InvalidOperationException($"Could not resolve type '{entityTypeDefinition.ClrType}'");

        var entity = Activator.CreateInstance(entityType)
            ?? throw new InvalidOperationException($"Could not create instance of type '{entityTypeDefinition.ClrType}'");

        await PopulateObjectValuesAsync(persistentObject, entity, session, cancellationToken);
        return entity;
    }

    // Resolved on first use rather than injected: the rights it applies are decided from the caller's
    // groups, and a group provider may itself map objects, which would make the constructor a cycle.
    // Null when the mapper was built by hand (tests), where there is no caller to present for.
    [Inject] private readonly IServiceProvider? services;
    private IAttributeRightsEnforcement? presenter;

    private IAttributeRightsEnforcement? Presenter => presenter ??= services?.GetService<IAttributeRightsEnforcement>();

    public ISystemEntityMapper AsSystem() => new SystemConstruction(this);

    public Task<PersistentObject> GetPersistentObjectAsync(
        string name, string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default)
        => PresentAsync(ScaffoldByName(name), verb, cancellationToken);

    public Task<PersistentObject> GetPersistentObjectAsync(
        Guid id, string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default)
        => PresentAsync(ScaffoldById(id), verb, cancellationToken);

    public Task<PersistentObject> GetPersistentObjectAsync<T>(
        string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default) where T : class
        => PresentAsync(ScaffoldFrom(ResolveDefByClrType(typeof(T))), verb, cancellationToken);

    public Task<PersistentObject> ToPersistentObjectAsync(
        object entity, Guid objectTypeId, BreadcrumbResult? breadcrumbs = null,
        string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default)
        => PresentAsync(ToPersistentObject(entity, objectTypeId, breadcrumbs), verb, cancellationToken);

    public Task<PersistentObject> ToPersistentObjectAsync<T>(
        T entity, BreadcrumbResult? breadcrumbs = null,
        string verb = SparkCoreActions.Read, CancellationToken cancellationToken = default) where T : class
        => PresentAsync(ToPersistentObject(entity, ResolveDefByClrType(typeof(T)).Id, breadcrumbs), verb, cancellationToken);

    private async Task<PersistentObject> PresentAsync(PersistentObject po, string verb, CancellationToken cancellationToken)
    {
        if (Presenter is { } enforcement)
            await enforcement.PresentAsync([po], verb, cancellationToken);
        return po;
    }

    private PersistentObject ScaffoldByName(string name)
    {
        var def = modelLoader.GetEntityTypeByName(name)
            ?? throw new KeyNotFoundException($"No entity type with Name '{name}' is registered.");
        return ScaffoldFrom(def);
    }

    private PersistentObject ScaffoldById(Guid id)
    {
        var def = modelLoader.GetEntityType(id)
            ?? throw new KeyNotFoundException($"No entity type with ObjectTypeId '{id}' is registered.");
        return ScaffoldFrom(def);
    }

    /// <summary>The elevated view: the same scaffolding and mapping, with no presentation.</summary>
    private sealed class SystemConstruction(EntityMapper mapper) : ISystemEntityMapper
    {
        public PersistentObject GetPersistentObject(string name) => mapper.ScaffoldByName(name);
        public PersistentObject GetPersistentObject(Guid id) => mapper.ScaffoldById(id);
        public PersistentObject GetPersistentObject<T>() where T : class => mapper.ScaffoldFrom(mapper.ResolveDefByClrType(typeof(T)));

        public PersistentObject ToPersistentObject(object entity, Guid objectTypeId, BreadcrumbResult? breadcrumbs = null)
            => mapper.ToPersistentObject(entity, objectTypeId, breadcrumbs);

        public PersistentObject ToPersistentObject<T>(T entity, BreadcrumbResult? breadcrumbs = null) where T : class
            => mapper.ToPersistentObject(entity, mapper.ResolveDefByClrType(typeof(T)).Id, breadcrumbs);
    }

    public void PopulateAttributeValues<T>(PersistentObject po, T entity, BreadcrumbResult? breadcrumbs = null) where T : class
        => PopulateAttributeValues(po, (object)entity, breadcrumbs);

    private EntityTypeDefinition ResolveDefByClrType(Type clrType)
    {
        var name = clrType.FullName ?? clrType.Name;
        return modelLoader.GetEntityTypeByClrType(name)
            ?? throw new KeyNotFoundException($"No entity type registered for CLR type '{name}'.");
    }

    private PersistentObject ToPersistentObject(object entity, Guid objectTypeId, BreadcrumbResult? breadcrumbs)
    {
        // `GetEntityType` may legitimately return null for projection / anonymous types
        // that don't have a declared EntityTypeDefinition. In that case we produce an
        // empty PO shell and let PopulateAttributeValues fill Id/Name.
        var def = modelLoader.GetEntityType(objectTypeId);
        var po = def is not null
            ? ScaffoldFrom(def)
            : new PersistentObject
            {
                Id = null,
                Name = entity.GetType().Name,
                ObjectTypeId = objectTypeId,
            };

        PopulateAttributeValues(po, entity, breadcrumbs);
        return po;
    }

    public void PopulateAttributeValues(PersistentObject po, object entity, BreadcrumbResult? breadcrumbs = null)
        => PopulateAttributeValues(po, entity, breadcrumbs, blanked: null);

    /// <param name="blanked">
    /// Breadcrumb tokens to render empty on this object's embedded rows, relative to it — what the owning
    /// document's per-row hook protects under a dotted name (<c>Jobs.Salary</c>, contributions M2c-2b).
    /// Null on a document, which reads its own set from <paramref name="breadcrumbs"/> by id.
    /// </param>
    private void PopulateAttributeValues(PersistentObject po, object entity, BreadcrumbResult? breadcrumbs, IReadOnlySet<string>? blanked)
    {
        var entityType = entity.GetType();

        // A value object's identity is its registered row key, which need not be called Id. Reading
        // it here is what puts the key on the wire, and putting it on the wire is what lets a save
        // match rows at all -- so a key that does not round-trip makes every save of the collection
        // look like a delete of every row plus a create of its replacement.
        var keyProperty = Abstractions.Model.SparkValueObjects.GetKeyPropertyName(entityType) ?? "Id";
        var idProperty = entityType.GetCachedProperty(keyProperty);
        po.Id = idProperty is not null ? AccessorCache.GetGetter(idProperty)(entity)?.ToString() : null;

        // Name/Breadcrumb come from the pre-resolved breadcrumb result (recursive, server-side).
        // The gate is on the LOOKUP MISSING, not on the object having no id: BreadcrumbResult holds
        // *document* ids, so an embedded AsDetail object is absent from it because it is embedded.
        // It is not absent because it is unkeyed -- since #382 every [ValueObject] carries a row
        // key, minted by a field initializer that runs during deserialization, so in memory every
        // embedded collection row has a non-empty po.Id that is never a key in this map. Testing
        // for an empty id here therefore skipped the renderer for every keyed row (#384).
        // On a miss, render the object's own [Breadcrumb] template in place, substituting the
        // resolved breadcrumb for each reference token -- the resolver descended into AsDetail
        // children, so those targets are resolved, and a redacted one stays redacted.
        var breadcrumb = breadcrumbs?.Get(po.Id);
        if (string.IsNullOrWhiteSpace(breadcrumb) && breadcrumbs is not null)
        {
            var def = modelLoader.GetEntityTypeByClrType(entityType.FullName ?? entityType.Name);
            breadcrumb = EmbeddedBreadcrumbRenderer.Render(
                entity, def, breadcrumbs, options?.Breadcrumb.ReferenceSeparator ?? ", ",
                entityTypeByClrType ??= modelLoader.GetEntityTypeByClrType, blanked);
        }

        // A document's own blanked tokens, for its embedded rows below; a row inherits its owner's.
        blanked ??= breadcrumbs?.BlankedFor(po.Id);
        if (string.IsNullOrWhiteSpace(breadcrumb))
            breadcrumb = entityType.Name;
        // Breadcrumb only: Name stays the entity type's name, which hooks and queries identify an
        // object by (`obj.Parent?.Name == "Account"`).
        po.Breadcrumb = breadcrumb;

        // An indexed loop: a foreach over the IReadOnlyList boxes its enumerator, per object and AsDetail row (#701,
        // PRD F7).
        var attributes = po.Attributes;
        for (var i = 0; i < attributes.Count; i++)
        {
            var attribute = attributes[i];
            // Dot-notation names (nested paths) are not populated here — reserved for
            // cross-field path access where PersistentObjectAttributeAsDetail isn't the
            // right fit.
            if (attribute.Name.Contains('.'))
                continue;

            var property = entityType.GetCachedProperty(attribute.Name);
            if (property is null || !property.CanRead)
                continue; // silent skip — attribute may be projection-only

            var raw = AccessorCache.GetGetter(property)(entity);

            // AsDetail attributes carry full nested PersistentObject(s) instead of a scalar
            // Value; delegate to the recursive populator.
            if (attribute is PersistentObjectAttributeAsDetail asDetail)
            {
                PopulateAsDetail(asDetail, raw, property.PropertyType, breadcrumbs, BreadcrumbResult.Relative(blanked, attribute.Name));
                continue;
            }

            attribute.Value = ConvertValueForWire(raw, property.PropertyType, attribute);

            if (breadcrumbs is null)
                continue;

            // Reference attributes: copy the referenced entity's pre-resolved breadcrumb (by id)
            // so the client can render it without a second round-trip. The breadcrumb is fully
            // recursive — the resolver already expanded any nested references.
            if (attribute.DataType == "Reference" && !attribute.IsArray
                && attribute.Value is string refId && !string.IsNullOrEmpty(refId))
            {
                attribute.Breadcrumb = breadcrumbs.Get(refId);
            }
            // Reference ARRAY: a breadcrumb per id (id → breadcrumb) so the client can render one
            // chip per selected reference.
            else if (attribute.DataType == "Reference" && attribute.IsArray
                && raw is System.Collections.IEnumerable refIds && raw is not string)
            {
                Dictionary<string, string?>? perId = null;
                foreach (var idObj in refIds)
                {
                    var id = idObj?.ToString();
                    if (string.IsNullOrEmpty(id)) continue;
                    (perId ??= [])[id] = breadcrumbs.Get(id);
                }
                attribute.Breadcrumbs = perId;
            }
        }
    }

    /// <summary>
    /// Forward-path recursion for AsDetail attributes: scaffold a nested PO per element of
    /// the entity's collection (array case) or one nested PO for the single field, and
    /// <see cref="PopulateAttributeValues"/> the child entity into it. The pre-scaffolded
    /// <see cref="PersistentObjectAttributeAsDetail.Object"/> from <see cref="ScaffoldFrom"/>
    /// is discarded when a populated one is available — keeping stale values from the empty
    /// scaffold would poison the wire value.
    /// </summary>
    private void PopulateAsDetail(PersistentObjectAttributeAsDetail attr, object? raw, Type propertyType,
        BreadcrumbResult? breadcrumbs, IReadOnlySet<string>? blanked)
    {
        // Never null for a row: an empty set stops the row reading a document's set by its row key.
        blanked ??= NoTokens;
        attr.Value = null; // AsDetail no longer carries a flat Value.

        if (attr.IsArray)
        {
            var elementType = GetCollectionElementType(propertyType);
            if (elementType is null)
            {
                attr.Objects = [];
                return;
            }
            var elementDef = modelLoader.GetEntityTypeByClrType(elementType.FullName ?? elementType.Name);
            if (elementDef is null)
            {
                attr.Objects = [];
                return;
            }

            var children = new List<PersistentObject>();
            if (raw is System.Collections.IEnumerable enumerable && raw is not string)
            {
                foreach (var item in enumerable)
                {
                    var child = ScaffoldFrom(elementDef);
                    if (item is not null)
                        PopulateAttributeValues(child, item, breadcrumbs, blanked);
                    children.Add(child);
                }
            }
            attr.Objects = children;
            return;
        }

        if (raw is null)
        {
            attr.Object = null;
            return;
        }

        var targetType = Nullable.GetUnderlyingType(propertyType) ?? propertyType;
        var childDefSingle = modelLoader.GetEntityTypeByClrType(targetType.FullName ?? targetType.Name);
        if (childDefSingle is null)
        {
            attr.Object = null;
            return;
        }

        var nested = ScaffoldFrom(childDefSingle);
        PopulateAttributeValues(nested, raw, breadcrumbs, blanked);
        attr.Object = nested;
    }

    /// <summary>
    /// Returns the element type for an array (<c>T[]</c>), a generic <see cref="IEnumerable{T}"/>,
    /// or a <c>List&lt;T&gt;</c>. Returns <c>null</c> for non-collection types. Cached per
    /// <see cref="Type"/> via <see cref="ReflectionCache"/>; called per-AsDetail-property
    /// per-row in the read path, so the cache hit matters.
    /// </summary>
    private static Type? GetCollectionElementType(Type propertyType)
        => ReflectionCache.GetOrAdd<(string Op, Type Type), Type?>(
            ("EntityMapper.CollectionElement", propertyType),
            static k => ResolveCollectionElementType(k.Type));

    private static Type? ResolveCollectionElementType(Type propertyType)
    {
        if (propertyType.IsArray)
            return propertyType.GetElementType();

        if (propertyType.IsGenericType)
        {
            var genericArgs = propertyType.GetGenericArguments();
            if (genericArgs.Length == 1) return genericArgs[0];
        }

        foreach (var itf in propertyType.GetInterfaces())
        {
            if (itf.IsGenericType && itf.GetGenericTypeDefinition() == typeof(IEnumerable<>))
                return itf.GetGenericArguments()[0];
        }

        return null;
    }

    /// <summary>
    /// Builds a scaffold PO (metadata only, values null) from an entity type definition.
    /// Shared by <see cref="ScaffoldByName(string)"/>, <see cref="ScaffoldById(Guid)"/>,
    /// and <see cref="ToPersistentObject(object, Guid, BreadcrumbResult?)"/>.
    /// Recurses through AsDetail attributes: for single AsDetail, the nested child PO is
    /// pre-scaffolded so UIs render an empty-but-structured form; for array AsDetail,
    /// <see cref="PersistentObjectAttributeAsDetail.Objects"/> starts as an empty list.
    /// </summary>
    private PersistentObject ScaffoldFrom(EntityTypeDefinition def)
    {
        var po = new PersistentObject
        {
            Id = null,
            Name = def.Name,
            ObjectTypeId = def.Id,
        };

        if (def.Attributes is not null)
        {
            foreach (var attrDef in def.Attributes)
                po.AddAttribute(FromDefinition(attrDef));
        }

        return po;
    }

    /// <summary>
    /// 14-field metadata copy from an <see cref="EntityAttributeDefinition"/> into a blank
    /// <see cref="PersistentObjectAttribute"/>. Single canonical owner of "which fields
    /// travel from schema to wire". Value stays null; populate step fills it.
    /// When <c>def.DataType == "AsDetail"</c>, returns a
    /// <see cref="PersistentObjectAttributeAsDetail"/> with the nested child PO pre-scaffolded
    /// (single) or an empty list (array).
    /// </summary>
    private PersistentObjectAttribute FromDefinition(EntityAttributeDefinition def)
    {
        if (def.DataType == "AsDetail")
        {
            var asDetail = new PersistentObjectAttributeAsDetail
            {
                Name = def.Name,
                Label = def.Label,
                Description = def.Description,
                DataType = def.DataType,
                IsArray = def.IsArray,
                IsRequired = def.IsRequired,
                IsReadOnly = def.IsReadOnly,
                Order = def.Order,
                ShowedOn = def.ShowedOn,
                Rules = def.Rules ?? [],
                Group = def.Group,
                Renderer = def.Renderer,
                RendererOptions = def.RendererOptions,
                Query = null,
                Value = null,
                AsDetailType = def.AsDetailType,
            };

            if (!def.IsArray && def.AsDetailType is not null)
            {
                var childDef = modelLoader.GetEntityTypeByClrType(def.AsDetailType);
                if (childDef is not null)
                    asDetail.Object = ScaffoldFrom(childDef);
            }
            else if (def.IsArray)
            {
                asDetail.Objects = [];
            }

            return asDetail;
        }

        return new PersistentObjectAttribute
        {
            Name = def.Name,
            Label = def.Label,
            Description = def.Description,
            DataType = def.DataType,
            IsArray = def.IsArray,
            IsRequired = def.IsRequired,
            IsReadOnly = def.IsReadOnly,
            Order = def.Order,
            ShowedOn = def.ShowedOn,
            Rules = def.Rules ?? [],
            Group = def.Group,
            Renderer = def.Renderer,
            RendererOptions = def.RendererOptions,
            Query = def.DataType == "Reference" ? def.Query : null,
            // The model's flag; AttributeRightsEnforcement.PresentAsync narrows it to the caller.
            CanAddNewReference = def.DataType == "Reference" && def.CanAddNewReference == true,
            LookupReferenceType = def.LookupReferenceType,
            Value = null,
        };
    }

    /// <summary>
    /// Converts a raw scalar property value to its wire representation: enums → string name,
    /// <see cref="Color"/> → <c>#RRGGBB</c>, everything else → passthrough. AsDetail values
    /// are no longer routed through here — <see cref="PopulateAsDetail"/> owns that path,
    /// producing a nested <see cref="PersistentObject"/> instead of a flat dictionary.
    /// </summary>
    private static object? ConvertValueForWire(object? raw, Type propertyType, PersistentObjectAttribute attribute)
    {
        if (raw is null) return null;

        var underlying = Nullable.GetUnderlyingType(propertyType) ?? propertyType;

        if (underlying.IsEnum)
            return raw.ToString();

        // Ids travel as their canonical strings (#536 D23 rule 4), one or a list of them.
        if (SparkIdValues.IsId(underlying))
            return SparkIdValues.ToText(raw);
        if (SparkIdValues.CollectionElementOf(propertyType) is not null)
            return SparkIdValues.ToTexts(raw).ToList();

        if (underlying == typeof(Color) && raw is Color colorValue)
            return colorValue.IsEmpty ? null : $"#{colorValue.R:x2}{colorValue.G:x2}{colorValue.B:x2}";

        return raw;
    }

    /// <summary>
    /// The document a nested populate writes into, and the AsDetail attribute it is inside (#700 M10): a file in an
    /// AsDetail row is bound to the document and <c>Parent.Field</c>, not to the row. Set by the outermost populate.
    /// </summary>
    private sealed record FileScope(object Root, string? RootTypeName, string Prefix);

    private FileScope? fileScope;

    /// <summary>
    /// <c>modelLoader.GetEntityTypeByClrType</c> as a delegate, made once: an instance method group converts to a new
    /// delegate at every use, here once per embedded breadcrumb (#701, PRD F7).
    /// </summary>
    private Func<string, EntityTypeDefinition?>? entityTypeByClrType;

    public async Task PopulateObjectValuesAsync(PersistentObject po, object entity,
        ISparkSession? session = null, CancellationToken cancellationToken = default)
    {
        if (fileScope is not null)
        {
            await PopulateObjectValuesCoreAsync(po, entity, session, cancellationToken);
            return;
        }

        fileScope = new FileScope(entity, modelLoader.GetEntityTypeByClrType(entity.GetType().FullName ?? entity.GetType().Name)?.Name, "");
        try
        {
            if (session is not null && fileValueHandler is not null)
                await fileValueHandler.BeginAsync(new SparkFileBeginContext(entity, session), cancellationToken);
            await PopulateObjectValuesCoreAsync(po, entity, session, cancellationToken);
        }
        finally
        {
            fileScope = null;
        }
    }

    private async Task PopulateObjectValuesCoreAsync(PersistentObject po, object entity,
        ISparkSession? session, CancellationToken cancellationToken)
    {
        var entityType = entity.GetType();
        var schemaAttributes = GetSchemaAttributeMap(entityType);

        TryWriteId(entityType, entity, po.Id);

        foreach (var attribute in po.Attributes)
        {
            if (attribute.Name.Contains('.'))
                continue;

            if (!IsWritableBySchema(attribute, schemaAttributes))
                continue;

            var property = entityType.GetCachedProperty(attribute.Name);
            if (property is null || !property.CanWrite)
                continue;

            await WritePropertyAsync(property, entity, attribute, session, includedDocuments: null, cancellationToken);
        }
    }

    public void PopulateObjectValues(PersistentObject po, object entity,
        Dictionary<string, object>? includedDocuments = null)
        => PopulateObjectValuesCore(po, entity, includedDocuments, skipFiles: false);

    private void PopulateObjectValuesCore(PersistentObject po, object entity,
        Dictionary<string, object>? includedDocuments, bool skipFiles)
    {
        var entityType = entity.GetType();
        var schemaAttributes = GetSchemaAttributeMap(entityType);

        TryWriteId(entityType, entity, po.Id);

        foreach (var attribute in po.Attributes)
        {
            if (attribute.Name.Contains('.'))
                continue;

            if (!IsWritableBySchema(attribute, schemaAttributes))
                continue;

            var property = entityType.GetCachedProperty(attribute.Name);
            if (property is null || !property.CanWrite)
                continue;

            if (skipFiles && IsFileProperty(property))
                continue;

            // Sync path: delegate to the async core with a null session. Complex-typed
            // References that can't resolve from includedDocuments throw synchronously
            // before any await point, so GetAwaiter().GetResult() won't deadlock.
            WritePropertyAsync(property, entity, attribute, session: null, includedDocuments, CancellationToken.None)
                .GetAwaiter().GetResult();
        }
    }

    /// <summary>
    /// R2-H8 schema-side write gate. The client-supplied attribute carries its
    /// own IsReadOnly flag, but that is advisory — the source of
    /// truth is the entity's schema definition. We look up the schema for the
    /// entity's CLR type and refuse any write to an attribute the schema marks
    /// as IsReadOnly=true. ⚠️ Visibility is layout, never a write gate (#264, G-Q7):
    /// protect a field with <c>isReadOnly</c> or an <c>Edit</c>/<c>New</c> deny.
    /// The removed visibility gate silently dropped the value a refresh hook
    /// had revealed (Fleet's police report number). Attributes whose name has no
    /// schema entry are also refused (defense-in-depth against client-introduced
    /// fields that happen to match a CLR property name not declared on the
    /// model).
    /// <para>
    /// When the entity type has no schema registration at all (e.g. ad-hoc
    /// internal mapping), the map is empty and every attribute is allowed —
    /// callers in that path have already bypassed the framework's contract.
    /// </para>
    /// </summary>
    private IReadOnlyDictionary<string, EntityAttributeDefinition>? GetSchemaAttributeMap(Type entityType)
    {
        var clrTypeName = entityType.FullName ?? entityType.Name;
        var entityTypeDef = modelLoader.GetEntityTypeByClrType(clrTypeName);
        if (entityTypeDef?.Attributes is not { } attributes)
            return null;
        return SchemaAttributeMaps.GetValue(attributes, static attributes =>
        {
            var map = new Dictionary<string, EntityAttributeDefinition>(StringComparer.Ordinal);
            foreach (var def in attributes)
                map[def.Name] = def;
            return map;
        });
    }

    /// <summary>
    /// The by-name map of a model type's attributes, built once per attributes array rather than on every save and every
    /// AsDetail row (#701 M1). Keyed by the array itself: the model loader hands out the same array until a reload
    /// replaces its definitions, and a replaced array is a new key, so a reload can never be answered from a stale map.
    /// </summary>
    private static readonly ConditionalWeakTable<EntityAttributeDefinition[], Dictionary<string, EntityAttributeDefinition>> SchemaAttributeMaps = new();

    private static bool IsWritableBySchema(PersistentObjectAttribute attribute,
        IReadOnlyDictionary<string, EntityAttributeDefinition>? schemaAttributes)
    {
        if (schemaAttributes is null) return true;
        if (!schemaAttributes.TryGetValue(attribute.Name, out var def))
            return false;
        if (def.IsReadOnly) return false;
        return true;
    }

    private void TryWriteId(Type entityType, object entity, string? id)
    {
        if (string.IsNullOrEmpty(id)) return;
        // Mirrors PopulateAttributeValues: a value object's key is whichever property [ValueKey]
        // named, and this is the write half of the same round trip.
        var keyProperty = Abstractions.Model.SparkValueObjects.GetKeyPropertyName(entityType) ?? "Id";
        var idProperty = entityType.GetCachedProperty(keyProperty);
        if (idProperty is null || !idProperty.CanWrite) return;

        // The row already holds this id, perhaps in another casing: ids compare ignoring case (#536 D7), a relational
        // store loads them lower case, and its tracked key refuses even a change of casing. A save that is refused
        // after the mapping then failed on that instead of answering its refusal (#777).
        if (AccessorCache.GetGetter(idProperty)(entity)?.ToString() is { } current
            && string.Equals(current, id, StringComparison.OrdinalIgnoreCase))
            return;

        // A "try" in name and in effect: an id the key property cannot hold is not the user's
        // input, so it stays the no-op it always was rather than becoming a validation error.
        try { SetPropertyValue(idProperty, entity, id); }
        catch (SparkValidationException) { }
    }

    private async Task WritePropertyAsync(PropertyInfo property, object entity,
        PersistentObjectAttribute attribute, ISparkSession? session,
        Dictionary<string, object>? includedDocuments, CancellationToken cancellationToken)
    {
        var targetType = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;

        // AsDetail: instantiate the nested CLR entity type and recurse. Single vs array
        // dispatch on the attribute (schema) rather than the property shape — an AsDetail
        // attribute should always find a matching collection/scalar on the entity.
        if (attribute is PersistentObjectAttributeAsDetail asDetail)
        {
            var outer = fileScope;
            if (outer is not null)
                fileScope = outer with { Prefix = outer.Prefix.Length == 0 ? asDetail.Name : $"{outer.Prefix}.{asDetail.Name}" };
            try
            {
                await WriteAsDetailAsync(asDetail, property, entity, session, includedDocuments, cancellationToken);
            }
            finally
            {
                fileScope = outer;
            }
            return;
        }

        // A stored file (#700): never deserialized from the client. Before the IsArray branch,
        // which would otherwise coerce a List<SparkImage> from the posted JSON — and with it a
        // forged fileId pointing at someone else's bytes (SP1).
        if (IsFileProperty(property))
        {
            await WriteFileAsync(property, entity, attribute, session, cancellationToken);
            return;
        }

        // TranslatedString merge — per-language overlay so partial updates don't drop
        // translations the client didn't send.
        if (targetType == typeof(TranslatedString))
        {
            MergeTranslatedString(property, entity, attribute.Value);
            return;
        }

        // Reference ARRAYS carry an array of ids in Value, not a single refId — route
        // them to the collection coercion path (SetPropertyValue) rather than the
        // single-reference resolver below, which would try to load one document per the
        // whole serialized array.
        if (attribute.IsArray)
        {
            SetPropertyValue(property, entity, attribute.Value);
            return;
        }

        // Reference attributes pointing at a complex entity type need resolution to
        // an actual entity instance. String-typed reference properties fall through
        // to the generic coercion path below — the refId is written as-is.
        if (attribute.DataType == "Reference"
            && targetType != typeof(string)
            && IsComplexType(targetType))
        {
            var refId = ExtractReferenceId(attribute.Value);
            if (string.IsNullOrEmpty(refId))
            {
                AccessorCache.GetSetter(property)(entity, null);
                return;
            }

            if (includedDocuments is not null && includedDocuments.TryGetValue(refId, out var preloaded))
            {
                AccessorCache.GetSetter(property)(entity, preloaded);
                return;
            }

            if (session is not null)
            {
                var loaded = await LoadReferenceAsync(session, targetType, refId, cancellationToken);
                AccessorCache.GetSetter(property)(entity, loaded);
                return;
            }

            throw new InvalidOperationException(
                $"PopulateObjectValues: reference attribute '{attribute.Name}' targets complex CLR type " +
                $"'{targetType.FullName}' and refId '{refId}' could not be resolved. " +
                "Pass a session to PopulateObjectValuesAsync, or pre-load the referenced document and " +
                "hand it in via includedDocuments.");
        }

        SetPropertyValue(property, entity, attribute.Value);
    }

    /// <summary>
    /// Inverse recursion for AsDetail attributes: instantiate the AsDetailType once per
    /// incoming nested PO and populate it via <see cref="PopulateObjectValuesAsync"/>. For
    /// <see cref="PersistentObjectAttributeAsDetail.IsArray"/>, assembles the resulting
    /// entities into the property's concrete collection shape (<c>T[]</c> vs <c>List&lt;T&gt;</c>
    /// vs <see cref="IEnumerable{T}"/>). Null / empty incoming clears the property.
    /// </summary>
    private async Task WriteAsDetailAsync(PersistentObjectAttributeAsDetail attr, PropertyInfo property,
        object entity, ISparkSession? session, Dictionary<string, object>? includedDocuments,
        CancellationToken cancellationToken)
    {
        var propertyType = property.PropertyType;

        if (attr.IsArray)
        {
            var elementType = GetCollectionElementType(propertyType)
                ?? throw new InvalidOperationException(
                    $"PopulateObjectValues: AsDetail array attribute '{attr.Name}' targets non-collection property '{property.Name}' of type '{propertyType.FullName}'.");

            EnsureAsDetailTypeDeclared(elementType, attr.Name);

            var incoming = attr.Objects ?? [];
            var items = new List<object?>(incoming.Count);

            // Rows that are still there keep their stored instance, so anything the incoming payload
            // is not allowed to write survives (see MatchStoredRows).
            var unmatched = MatchStoredRows(property, entity);

            // The row type's own rights, resolved once. EnsureAsDetailTypeDeclared already ran, so
            // the definition is present.
            var rowTypeName = modelLoader.GetEntityTypeByClrType(elementType.FullName ?? elementType.Name)!.Name;
            bool? canEditRows = null;
            var restored = 0;

            foreach (var childPo in incoming)
            {
                if (childPo is null)
                {
                    items.Add(null);
                    continue;
                }

                object childEntity;
                if (!string.IsNullOrEmpty(childPo.Id) && unmatched.TryGetValue(childPo.Id!, out var storedRow))
                {
                    // Consume it: two incoming rows claiming one stored key must not both alias the
                    // same instance, which would put the same object in the collection twice.
                    unmatched.Remove(childPo.Id!);

                    if (permissionService is not null)
                        canEditRows ??= await permissionService.IsAllowedAsync("Edit", rowTypeName, cancellationToken);

                    if (canEditRows is false)
                    {
                        // Restore rather than refuse, following ShieldProtectedAttributesAsync: a
                        // save that also touches something the caller may change should still
                        // succeed, with the rest unchanged. Not populating IS the restore -- the
                        // stored instance goes back exactly as it was.
                        items.Add(storedRow);
                        // Only a row the caller tried to change was restored. A row posted back as it
                        // is stored (every row of a reorder, or of a save that edited only the parent)
                        // lost nothing, and warning about it told the user their edits were gone.
                        if (await RowWouldChangeAsync(childPo, storedRow, session, depth: 0, cancellationToken))
                            restored++;
                        continue;
                    }

                    childEntity = storedRow;
                }
                else
                {
                    if (permissionService is not null)
                        await permissionService.EnsureAuthorizedAsync("New", rowTypeName, cancellationToken);

                    // A row with no key, or one whose key matches nothing stored, is new. Its key is
                    // minted by the field initializer that runs right here.
                    childEntity = Activator.CreateInstance(elementType)
                        ?? throw new InvalidOperationException(
                            $"PopulateObjectValues: could not instantiate AsDetail element type '{elementType.FullName}'.");
                }

                await PopulateObjectValuesAsync(childPo, childEntity, session, cancellationToken);
                items.Add(childEntity);
            }

            // Anything still unmatched is a row the payload dropped.
            if (unmatched.Count > 0 && permissionService is not null)
                await permissionService.EnsureAuthorizedAsync("Delete", rowTypeName, cancellationToken);

            // ⚠️ A silent restore is indistinguishable from a bug: the save succeeds, the user gets
            // no error, and their edits are gone. Say so.
            if (restored > 0)
            {
                clientAccessor?.Notify(
                    $"{restored} {rowTypeName} row(s) were left unchanged: you may not edit them.",
                    Abstractions.ClientOperations.NotificationKind.Warning);
            }

            AccessorCache.GetSetter(property)(entity, BuildCollection(items, propertyType, elementType));
            return;
        }

        if (attr.Object is null)
        {
            AccessorCache.GetSetter(property)(entity, null);
            return;
        }

        var targetType = Nullable.GetUnderlyingType(propertyType) ?? propertyType;
        EnsureAsDetailTypeDeclared(targetType, attr.Name);

        // A single nested object is matched by its property name, which cannot go missing or be
        // reordered — so it needs no key, and merging onto the stored instance is unconditional.
        var child = AccessorCache.GetGetter(property)(entity) is { } existing && existing.GetType() == targetType
            ? existing
            : Activator.CreateInstance(targetType)
                ?? throw new InvalidOperationException(
                    $"PopulateObjectValues: could not instantiate AsDetail type '{targetType.FullName}' for attribute '{attr.Name}'.");

        await PopulateObjectValuesAsync(attr.Object, child, session, cancellationToken);
        AccessorCache.GetSetter(property)(entity, child);
    }

    /// <summary>
    /// Whether populating <paramref name="stored"/> from <paramref name="po"/> would change it: each
    /// attribute the populate would write is written onto a scratch instance seeded with a copy of the
    /// stored value, and the results are compared as JSON. Nested AsDetail rows are compared row by row,
    /// in order and by key.
    /// </summary>
    /// <remarks>
    /// ⚠️ Decides only whether a restore is <em>announced</em>; the stored row is restored either way.
    /// So every doubt (a value the row cannot take, a type that cannot be copied, too deep a nesting)
    /// answers "changed": the worst a wrong answer can do is a needless warning, never a silent loss.
    /// The stored row is never written to — a TranslatedString merge mutates the instance it merges
    /// into, which is why the scratch gets a copy.
    /// </remarks>
    private async Task<bool> RowWouldChangeAsync(PersistentObject po, object stored,
        ISparkSession? session, int depth, CancellationToken cancellationToken)
    {
        const int maxDepth = 8;
        if (depth > maxDepth)
            return true;

        var rowType = stored.GetType();
        var schemaAttributes = GetSchemaAttributeMap(rowType);

        foreach (var attribute in po.Attributes)
        {
            // The same skips as PopulateObjectValuesAsync: what it would not write cannot change the row.
            if (attribute.Name.Contains('.') || !IsWritableBySchema(attribute, schemaAttributes))
                continue;

            var property = rowType.GetCachedProperty(attribute.Name);
            if (property is null || !property.CanWrite)
                continue;

            var current = AccessorCache.GetGetter(property)(stored);

            if (attribute is PersistentObjectAttributeAsDetail asDetail)
            {
                if (await AsDetailWouldChangeAsync(asDetail, current, session, depth + 1, cancellationToken))
                    return true;
                continue;
            }

            // A stored file (#700 M10) is compared by file id, never written to a scratch: that write would claim the
            // upload token, and a token claimed for a scratch is spent.
            if (IsFileProperty(property))
            {
                if (FileValueWouldChange(attribute.Value, current))
                    return true;
                continue;
            }

            try
            {
                var scratch = Activator.CreateInstance(rowType);
                if (scratch is null || !TryCopyValue(current, property.PropertyType, out var seed))
                    return true;

                AccessorCache.GetSetter(property)(scratch, seed);
                await WritePropertyAsync(property, scratch, attribute, session, includedDocuments: null, cancellationToken);

                if (!SameValue(AccessorCache.GetGetter(property)(scratch), current, property.PropertyType))
                    return true;
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception)
            {
                // A value the row cannot take (or a row type without a parameterless constructor) is
                // not "unchanged".
                return true;
            }
        }

        return false;
    }

    /// <summary>The AsDetail half of <see cref="RowWouldChangeAsync"/>: same rows, same order, same content.</summary>
    private async Task<bool> AsDetailWouldChangeAsync(PersistentObjectAttributeAsDetail attr, object? current,
        ISparkSession? session, int depth, CancellationToken cancellationToken)
    {
        if (!attr.IsArray)
        {
            if (attr.Object is null)
                return current is not null;
            return current is null || await RowWouldChangeAsync(attr.Object, current, session, depth, cancellationToken);
        }

        var incoming = attr.Objects ?? [];
        var stored = current is System.Collections.IEnumerable rows && current is not string
            ? rows.Cast<object?>().ToList()
            : [];

        if (incoming.Count != stored.Count)
            return true;

        for (var i = 0; i < incoming.Count; i++)
        {
            var (row, storedRow) = (incoming[i], stored[i]);
            if (row is null || storedRow is null)
            {
                if (row is not null || storedRow is not null)
                    return true;
                continue;
            }

            // A different key at this position is a reorder, an add or a remove: a change either way.
            if (string.IsNullOrEmpty(row.Id) || row.Id != Abstractions.Model.SparkValueObjects.GetKey(storedRow))
                return true;

            if (await RowWouldChangeAsync(row, storedRow, session, depth, cancellationToken))
                return true;
        }

        return false;
    }

    /// <summary>
    /// A copy of <paramref name="value"/> that a write may mutate. Strings and value types are
    /// copied by assignment; anything else goes through a JSON round trip.
    /// </summary>
    private static bool TryCopyValue(object? value, Type type, out object? copy)
    {
        if (value is null || value is string || value.GetType().IsValueType)
        {
            copy = value;
            return true;
        }

        try
        {
            copy = JsonSerializer.Deserialize(JsonSerializer.Serialize(value, type, RowComparisonOptions), type, RowComparisonOptions);
            return true;
        }
        catch (Exception ex) when (ex is JsonException or NotSupportedException or InvalidOperationException)
        {
            copy = null;
            return false;
        }
    }

    private static bool SameValue(object? left, object? right, Type type)
        => JsonSerializer.Serialize(left, type, RowComparisonOptions) == JsonSerializer.Serialize(right, type, RowComparisonOptions);

    /// <summary>Plain options for copying and comparing row values: every property, as stored.</summary>
    private static readonly JsonSerializerOptions RowComparisonOptions = new();

    /// <summary>
    /// For coercing an in-process collection into a collection property. Built once: a new
    /// <see cref="JsonSerializerOptions"/> per call resolved the target's contract again on every write (#701 M1).
    /// </summary>
    private static readonly JsonSerializerOptions CollectionCoercionOptions = new() { PropertyNameCaseInsensitive = true };

    /// <summary>
    /// The rows currently stored on <paramref name="entity"/>, keyed so an incoming row can claim
    /// the instance it is an edit of.
    /// </summary>
    /// <remarks>
    /// This is what stops a save destroying data it never carried. An AsDetail collection is
    /// rebuilt from the wire, and <see cref="IsWritableBySchema"/> refuses to write a property the
    /// model marks read-only — correct for a client-supplied value, but on a <em>fresh</em> instance
    /// there is no stored value left to refuse in favour of, so the field is simply gone. On
    /// <c>EventColumnMapping</c> that was <c>LastError</c>, <c>LastErrorAtUtc</c> and
    /// <c>LastFiredAtUtc</c>: three fields the server owns, wiped whenever a user edited an
    /// unrelated field on the parent board. Populating onto the stored row instead means those
    /// values were never lost in the first place.
    /// <para>
    /// Empty for a create, which is the right answer — every incoming row is then new.
    /// </para>
    /// <para>
    /// ⚠️ Rows whose key is empty are skipped rather than matched positionally. A keyless stored row
    /// predates the backfill migration, and guessing which incoming row it corresponds to would be
    /// exactly the silent mismatch the key exists to prevent.
    /// </para>
    /// </remarks>
    private static Dictionary<string, object> MatchStoredRows(PropertyInfo property, object entity)
    {
        var byKey = new Dictionary<string, object>(StringComparer.Ordinal);

        if (AccessorCache.GetGetter(property)(entity) is not System.Collections.IEnumerable stored)
            return byKey;

        foreach (var row in stored)
        {
            if (row is null)
                continue;

            var key = Abstractions.Model.SparkValueObjects.GetKey(row);
            if (!string.IsNullOrEmpty(key))
                byKey[key!] = row;
        }

        return byKey;
    }

    /// <summary>
    /// Fails closed when an AsDetail child CLR type has no registered <see cref="EntityTypeDefinition"/>
    /// (security sweep M1). The per-attribute write gate (<see cref="IsWritableBySchema"/>) treats a
    /// missing schema map as allow-all — deliberate for top-level internal mapping, but a
    /// mass-assignment hole when applied to a client-supplied AsDetail child of an undeclared type:
    /// any writable CLR property becomes settable by name. Every legitimately-declared AsDetail
    /// child has its own model file, so a null definition here means the type was never modelled —
    /// which cannot be edited safely, so it is refused rather than blindly populated.
    /// </summary>
    private void EnsureAsDetailTypeDeclared(Type childType, string attributeName)
    {
        var clrTypeName = childType.FullName ?? childType.Name;
        if (modelLoader.GetEntityTypeByClrType(clrTypeName) is null)
            throw new InvalidOperationException(
                $"AsDetail attribute '{attributeName}' targets type '{clrTypeName}', which has no "
                + "registered model. An undeclared AsDetail child type cannot be written safely "
                + "(no schema to gate its attributes). Register the type (add it to the model and "
                + "run --spark-synchronize-model).");
    }

    /// <summary>
    /// Assembles <paramref name="items"/> into the collection shape declared by
    /// <paramref name="propertyType"/>: a typed array when the property is <c>T[]</c>,
    /// a <c>List&lt;T&gt;</c> when the property is List/IList/ICollection/IEnumerable,
    /// otherwise falls through to a typed array. Preserves element order.
    /// </summary>
    private static object BuildCollection(List<object?> items, Type propertyType, Type elementType)
    {
        if (propertyType.IsArray)
        {
            var array = Array.CreateInstance(elementType, items.Count);
            for (var i = 0; i < items.Count; i++)
                array.SetValue(items[i], i);
            return array;
        }

        var listType = typeof(List<>).MakeGenericType(elementType);
        var list = (System.Collections.IList)Activator.CreateInstance(listType)!;
        foreach (var item in items)
            list.Add(item);
        return list;
    }

    private static void MergeTranslatedString(PropertyInfo property, object entity, object? raw)
    {
        var incoming = ParseTranslatedString(raw);

        if (incoming is null)
        {
            // Explicit null / empty incoming clears the property — matches "write null to erase".
            AccessorCache.GetSetter(property)(entity, null);
            return;
        }

        var existing = AccessorCache.GetGetter(property)(entity) as TranslatedString;
        if (existing is null)
        {
            AccessorCache.GetSetter(property)(entity, incoming);
            return;
        }

        // Merge: incoming languages overwrite; languages absent from the incoming dict
        // survive on the existing entity.
        foreach (var (lang, value) in incoming.Translations)
            existing.Translations[lang] = value;
    }

    private static TranslatedString? ParseTranslatedString(object? raw)
    {
        if (raw is null) return null;
        if (raw is TranslatedString ts) return ts;

        if (raw is JsonElement je)
        {
            if (je.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return null;
            if (je.ValueKind == JsonValueKind.Object)
            {
                var parsed = new TranslatedString();
                foreach (var prop in je.EnumerateObject())
                {
                    var text = prop.Value.ValueKind == JsonValueKind.String
                        ? prop.Value.GetString()
                        : prop.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined
                            ? null
                            : prop.Value.ToString();
                    if (text is not null) parsed.Translations[prop.Name] = text;
                }
                return parsed.Translations.Count == 0 ? null : parsed;
            }
            return null;
        }

        if (raw is IDictionary<string, string> stringDict)
        {
            if (stringDict.Count == 0) return null;
            var parsed = new TranslatedString();
            foreach (var (k, v) in stringDict) parsed.Translations[k] = v;
            return parsed;
        }

        if (raw is IDictionary<string, object?> objDict)
        {
            var parsed = new TranslatedString();
            foreach (var (k, v) in objDict)
            {
                if (v is null) continue;
                parsed.Translations[k] = v is string s ? s : v.ToString()!;
            }
            return parsed.Translations.Count == 0 ? null : parsed;
        }

        if (raw is string json && !string.IsNullOrWhiteSpace(json))
        {
            try
            {
                using var doc = JsonDocument.Parse(json);
                return ParseTranslatedString(doc.RootElement.Clone());
            }
            catch (JsonException)
            {
                return null;
            }
        }

        return null;
    }

    private static string? ExtractReferenceId(object? value)
    {
        if (value is null) return null;
        if (value is string s) return string.IsNullOrEmpty(s) ? null : s;
        if (value is JsonElement je)
        {
            return je.ValueKind switch
            {
                JsonValueKind.String => je.GetString(),
                JsonValueKind.Null or JsonValueKind.Undefined => null,
                _ => je.ToString(),
            };
        }
        return value.ToString();
    }

    private async Task<object?> LoadReferenceAsync(ISparkSession session,
        Type targetType, string refId, CancellationToken cancellationToken)
    {
        var loaded = await session.LoadAsync(targetType, refId, cancellationToken).ConfigureAwait(false);
        if (loaded is null)
            return null;

        // Id-to-type binding (security sweep C2): refId is client-supplied and RavenDB's LoadAsync
        // deserializes a foreign-collection document into targetType all the same — which would
        // copy any document (a SparkUser's PasswordHash) into the caller's own entity and back out
        // on read. The declared reference target type (from [Reference(typeof(X))]) is trusted; a
        // document whose real @collection isn't that type's is not a valid reference target.
        if (!(collectionGuard ?? DefaultCollectionGuard).BelongsToAuthorizedCollection(session, loaded, targetType))
            return null;

        return loaded;
    }

    /// <summary>
    /// Options for deserializing a raw client-supplied JSON object/array straight onto a complex
    /// CLR property. That path has no per-child schema gate — the model only describes the
    /// attribute being written, not the members of the type behind it — so <c>[IgnoreProperty]</c>
    /// is enforced by dropping those members from the contract itself.
    /// <para>
    /// Built once: <see cref="JsonSerializerOptions"/> caches type metadata internally, so a
    /// fresh instance per call would re-resolve the contract for every write.
    /// </para>
    /// </summary>
    private static readonly JsonSerializerOptions ComplexValueOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver
        {
            Modifiers =
            {
                static typeInfo =>
                {
                    for (var i = typeInfo.Properties.Count - 1; i >= 0; i--)
                    {
                        if (typeInfo.Properties[i].AttributeProvider is PropertyInfo p
                            && p.IsIgnoredForSparkModel())
                        {
                            typeInfo.Properties.RemoveAt(i);
                        }
                    }
                },
            },
        },
    };

    /// <summary>A <see cref="SparkFile"/>/<see cref="SparkImage"/> property, or a collection of them (#700).</summary>
    internal static bool IsFileProperty(PropertyInfo property)
    {
        var type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
        return Abstractions.Model.SparkModelShape.GetFileDataType(GetCollectionElementType(type) ?? type) is not null;
    }

    /// <summary>
    /// Whether a posted file value would change what <paramref name="current"/> holds: any upload token does, and so does a
    /// different list of file ids (order included). Only decides whether a restore is announced, so a value it cannot read
    /// counts as a change.
    /// </summary>
    private static bool FileValueWouldChange(object? posted, object? current)
    {
        List<string> held = current switch
        {
            null => [],
            SparkFile single => [single.FileId],
            System.Collections.IEnumerable many => many.OfType<SparkFile>().Select(f => f.FileId).ToList(),
            _ => [],
        };

        JsonElement value;
        try
        {
            value = posted switch
            {
                null => default,
                JsonElement element => element,
                _ => JsonSerializer.SerializeToElement(posted, posted.GetType(), JsonSerializerOptions.Web),
            };
        }
        catch (Exception)
        {
            return true;
        }

        List<JsonElement> items = value.ValueKind switch
        {
            JsonValueKind.Undefined or JsonValueKind.Null => [],
            JsonValueKind.Array => value.EnumerateArray().ToList(),
            _ => [value],
        };
        if (items.Count != held.Count)
            return true;

        for (var i = 0; i < items.Count; i++)
        {
            if (items[i].ValueKind != JsonValueKind.Object)
                return true;
            string? fileId = null;
            foreach (var member in items[i].EnumerateObject())
            {
                if (string.Equals(member.Name, "uploadToken", StringComparison.OrdinalIgnoreCase))
                    return true;
                if (string.Equals(member.Name, "fileId", StringComparison.OrdinalIgnoreCase) && member.Value.ValueKind == JsonValueKind.String)
                    fileId = member.Value.GetString();
            }
            if (fileId != held[i])
                return true;
        }
        return false;
    }

    private async Task WriteFileAsync(PropertyInfo property, object entity, PersistentObjectAttribute attribute,
        ISparkSession? session, CancellationToken cancellationToken)
    {
        // Loud, never a silent drop: a file value that reached a path which cannot claim it would
        // otherwise leave the stored file in place while the save reported success.
        if (session is null)
            throw new InvalidOperationException(
                $"File attribute '{attribute.Name}' can only be saved through PopulateObjectValuesAsync (claiming an upload needs a session).");

        if (fileValueHandler is null)
            throw new InvalidOperationException(
                $"'{entity.GetType().Name}.{attribute.Name}' is a file attribute, but file attributes are not enabled. Call spark.AddFiles() (MintPlayer.Spark.Files).");

        var definition = modelLoader.GetEntityTypeByClrType(entity.GetType().FullName ?? entity.GetType().Name);
        var owner = fileScope is { Prefix.Length: > 0 } scope
            ? new SparkFileOwner(scope.Root, scope.RootTypeName, $"{scope.Prefix}.{attribute.Name}")
            : null;
        await fileValueHandler.WriteAsync(new SparkFileWriteContext(
            entity, property, attribute,
            definition?.Attributes.FirstOrDefault(a => a.Name == attribute.Name),
            definition?.Name,
            session,
            owner), cancellationToken);
    }

    private void SetPropertyValue(PropertyInfo property, object entity, object? value)
    {
        var targetType = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
        var setter = AccessorCache.GetSetter(property);

        // Handle JsonElement - either extract simple value or deserialize complex types
        if (value is JsonElement je)
        {
            if (je.ValueKind == JsonValueKind.Array)
            {
                // Deserialize array/collection of complex objects (e.g., CarreerJob[], List<CarreerJob>)
                try
                {
                    var deserializedValue = je.Deserialize(targetType, ComplexValueOptions);
                    setter(entity, deserializedValue);
                }
                catch (JsonException) when (GetCollectionElementType(targetType) is { } elementType
                    && !IsComplexType(Nullable.GetUnderlyingType(elementType) ?? elementType))
                {
                    // A list of plain values (List<string>, int[]) whose items are not of the element
                    // type — ["x"] or [null] for an int[]. Skipping it, as below, reported success and
                    // kept the stored list: an edit lost with no signal. Report it as the scalar path
                    // reports a value it cannot read.
                    throw new SparkValidationException(
                        $"'{je.GetRawText()}' is not a valid list of {elementType.Name} values for {property.Name}.", property.Name);
                }
                catch
                {
                    // Skip properties that can't be deserialized
                }
                return;
            }
            if (je.ValueKind == JsonValueKind.Object && IsComplexType(targetType))
            {
                // Deserialize complex objects (like Address) directly from JsonElement
                try
                {
                    var deserializedValue = je.Deserialize(targetType, ComplexValueOptions);
                    setter(entity, deserializedValue);
                }
                catch (JsonException)
                {
                    // An object the property's type cannot be read from used to be skipped here, so the save
                    // reported success and kept the stored value: an edit lost with no signal (#700 PRD §3.1,
                    // the swallowed conversion). It is the scalar path's validation failure.
                    throw new SparkValidationException(
                        $"The value is not a valid {targetType.Name} for {property.Name}.", property.Name);
                }
                return;
            }
            else
            {
                value = ExtractJsonElementValue(je);
            }
        }

        // Collection target handed a non-JsonElement enumerable directly (e.g. a
        // List<string> of reference ids assembled in-process rather than off the wire):
        // round-trip through JSON so element coercion uses the same path as the
        // JsonElement-array branch above. AsDetail arrays never reach here — they are
        // handled by WriteAsDetailAsync before SetPropertyValue.
        if (value is not null && value is System.Collections.IEnumerable && value is not string
            && GetCollectionElementType(targetType) is not null)
        {
            try
            {
                setter(entity, JsonSerializer.SerializeToElement(value).Deserialize(targetType, CollectionCoercionOptions));
            }
            catch
            {
                // Skip values that can't be coerced into the collection type.
            }
            return;
        }

        if (value == null)
        {
            if (Nullable.GetUnderlyingType(property.PropertyType) != null || !property.PropertyType.IsValueType)
            {
                setter(entity, null);
            }
            return;
        }

        try
        {
            object? convertedValue;

            if (targetType == typeof(string))
            {
                convertedValue = value.ToString();
            }
            // An id (#536 D23): the wire carries its canonical string; Id<T> lowers it (D7).
            else if (SparkIdValues.IsId(targetType))
            {
                convertedValue = SparkIdValues.FromText(property.PropertyType, value.ToString());
            }
            else if (targetType == typeof(Guid))
            {
                convertedValue = value is Guid g ? g : Guid.Parse(value.ToString()!);
            }
            // Every string parse below is culture-invariant. The wire format does not depend on where
            // the server runs, so neither may its reading: under the current culture "04/03/2026" is
            // a different day in fr-FR than in en-US, and "1.5" is not a number at all in fr-FR.
            else if (targetType == typeof(DateTime))
            {
                convertedValue = value is DateTime dt ? dt : DateTime.Parse(value.ToString()!, CultureInfo.InvariantCulture);
            }
            // Without this branch a DateTimeOffset fell through to Convert.ChangeType, which throws
            // InvalidCastException because DateTimeOffset does not implement IConvertible (DateTime
            // does) — and the catch below swallowed it, so the save reported success and the value
            // never changed. Clearing a nullable one always worked, because the null branch above
            // returns before the try; only setting was silently dropped.
            //
            // AssumeUniversal, not RoundtripKind: an offset the client sent is preserved either way,
            // but a string with NO offset is read as local time under RoundtripKind, which would
            // stamp the server's offset onto the value. AssumeUniversal applies only when the string
            // carries no offset, which is the contract — Spark preserves offsets it is given and
            // treats an absent one as UTC. (AdjustToUniversal is the one to avoid: it flattens every
            // offset to +00:00, reintroducing the read-side defect on the way in.) The query filter
            // path reads the same strings through the same helper, so a value filters as it saves.
            else if (targetType == typeof(DateTimeOffset))
            {
                convertedValue = value is DateTimeOffset dto ? dto : WireDateTimeOffset.Parse(value.ToString()!);
            }
            // ng-spark's forms send a `date` attribute as local midnight with the browser's offset
            // ("2026-04-03T00:00:00+02:00", fromDateInput in datetime-local.ts, #403), which DateOnly.Parse
            // refuses. A DateOnly is the calendar day as written, so the offset is dropped, never applied:
            // converting to UTC first would turn the 3rd into the 2nd east of Greenwich.
            else if (targetType == typeof(DateOnly))
            {
                convertedValue = value is DateOnly d ? d
                    : DateTimeOffset.TryParse(value.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var written)
                        && value.ToString()!.Contains('T')
                        ? DateOnly.FromDateTime(written.DateTime)
                        : DateOnly.Parse(value.ToString()!, CultureInfo.InvariantCulture);
            }
            else if (targetType == typeof(Color))
            {
                convertedValue = ColorTranslator.FromHtml(value.ToString()!);
            }
            else if (targetType.IsEnum)
            {
                // Case-insensitive, as the query filter's enum parse is: the two must accept the same
                // spellings, or a value that filters fine cannot be saved.
                convertedValue = Enum.Parse(targetType, value.ToString()!, ignoreCase: true);
            }
            else
            {
                convertedValue = Convert.ChangeType(value, targetType, CultureInfo.InvariantCulture);
            }

            setter(entity, convertedValue);
        }
        catch (Exception ex) when (ex is FormatException or InvalidCastException or OverflowException or ArgumentException)
        {
            // A value that cannot be read as the property's type used to be skipped here, so the save
            // reported success and the field kept its old value — an edit lost with no signal. It is a
            // validation failure: report it the way every other one reaches the client (400, naming
            // the attribute). An empty string stays a no-op, as it always was: that is what a cleared
            // input sends, and refusing it would turn "left blank" into an error.
            if (value is string blank && string.IsNullOrWhiteSpace(blank))
                return;

            throw new SparkValidationException(
                $"'{value}' is not a valid {targetType.Name} value for {property.Name}.", property.Name);
        }
        catch
        {
            // Anything else is not a statement about the value; keep the long-standing skip.
        }
    }

    private static object? ExtractJsonElementValue(JsonElement element)
    {
        return element.ValueKind switch
        {
            JsonValueKind.String => element.GetString(),
            JsonValueKind.Number when element.TryGetInt32(out var i) => i,
            JsonValueKind.Number when element.TryGetInt64(out var l) => l,
            JsonValueKind.Number when element.TryGetDecimal(out var d) => d,
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.Null => null,
            JsonValueKind.Undefined => null,
            _ => element.ToString()
        };
    }

    private static bool IsComplexType(Type type)
    {
        // A complex type is a class (not string) that has its own properties
        if (type == typeof(string) || type.IsValueType || type.IsEnum || type.IsPrimitive)
            return false;

        // Check if it's a class with public properties
        return type.GetCachedProperties().Length > 0;
    }

}

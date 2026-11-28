using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Links;
using MintPlayer.Spark.Abstractions.Reflection;

namespace MintPlayer.Spark.Services;

/// <summary>Puts a query's secured rows on the wire (<see cref="QueryResultProjector"/>).</summary>
internal interface IQueryResultProjector
{
    /// <summary>
    /// The rows as wire items, each with its document etag (#467, D14) and its canonical page path (<c>href</c>, #602):
    /// what every path that puts query rows on the wire calls. One metadata request per page (<see cref="Abstractions.Storage.ISparkSession.GetVersionsAsync"/>).
    /// </summary>
    /// <param name="rows">Rows that have been through <c>RowSecurityGate</c>; see <see cref="QueryResultProjector.Project"/>.</param>
    /// <param name="queryName">Named in the diagnostics, because the author's question is always "which query?".</param>
    Task<IReadOnlyList<QueryResultItem>> ToItemsAsync(
        RowSecurityGate.SecuredRows rows, IReadOnlyList<QueryColumn> columns, string queryName, CancellationToken cancellationToken = default);

    /// <summary>The rows as wire items with their <c>href</c> but no etag: a selection, which is never deleted from a grid.</summary>
    IReadOnlyList<QueryResultItem> ToItems(RowSecurityGate.SecuredRows rows, IReadOnlyList<QueryColumn> columns, string queryName);
}

/// <summary>
/// Turns the mapped rows of a query into the wire shape: columns once, then id + values per row.
/// </summary>
/// <remarks>
/// A service, so the row half takes what it needs (the session for the etags, <see cref="ISparkEntityLinks"/> for the
/// <c>href</c>) from DI instead of from every caller (#602 review). The column half, <see cref="BuildColumns"/>, and the
/// projection itself, <see cref="Project"/>, stay static: pure functions of their arguments, used by tests and guards
/// with no container.
/// </remarks>
/// <remarks>
/// The mapping pipeline still builds a <see cref="PersistentObject"/> per row internally, and this
/// projects it. That is deliberate rather than transitional: redaction
/// (<c>IRowSecurity.RedactAsync</c>), breadcrumb resolution and reference display all operate on
/// attribute-shaped rows, and re-expressing them over a second row type would mean two
/// implementations of the same security-relevant logic. Projecting at the boundary keeps one, and
/// the saving that mattered — the wire — is realised either way.
/// </remarks>
[Register(typeof(IQueryResultProjector), ServiceLifetime.Scoped)]
internal sealed partial class QueryResultProjector : IQueryResultProjector
{
    // Only its version read is used, which runs outside the session's tracking and request count: a caller
    // on its own session (the live stream opens one per evaluation) loses nothing by the scope's.
    [Inject] private readonly Abstractions.Storage.ISparkSession session;
    [Inject] private readonly ISparkEntityLinks links;
    [Inject] private readonly IModelLoader modelLoader;

    public async Task<IReadOnlyList<QueryResultItem>> ToItemsAsync(
        RowSecurityGate.SecuredRows rows, IReadOnlyList<QueryColumn> columns, string queryName, CancellationToken cancellationToken = default)
    {
        // Versions are read per entity type (#536 D27): a relational store answers from the type's table.
        // Ignoring case like RavenDB's ids: it keys a version by the stored id, and a document stored before typed ids
        // keeps its casing there ("People/…") while its typed row id is lower case (D7).
        var etags = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var group in rows.Rows.Where(row => !string.IsNullOrEmpty(row.Id)).GroupBy(row => row.ObjectTypeId))
        {
            if (modelLoader.GetEntityType(group.Key)?.ClrType is not { Length: > 0 } clrType
                || SparkTypeResolver.ResolveClrType(clrType) is not { } entityType)
                continue;
            foreach (var (id, version) in await session.GetVersionsAsync(entityType, group.Select(row => row.Id!), cancellationToken))
                etags[id] = version;
        }
        return Project(rows, columns, queryName, etags, links);
    }

    public IReadOnlyList<QueryResultItem> ToItems(RowSecurityGate.SecuredRows rows, IReadOnlyList<QueryColumn> columns, string queryName)
        => Project(rows, columns, queryName, etags: null, links);

    /// <summary>
    /// The columns of a query over <paramref name="definition"/>: the visible attributes flagged for
    /// the query surface, in declared order — or in the order the query's <c>columnOrder</c> draws them
    /// (#284), which can also hide some.
    /// </summary>
    /// <remarks>
    /// This rule used to live in the client (<c>visibleGridAttributes</c>), which meant the server
    /// sent every attribute of every row and the client decided what to draw. Moving it here is not
    /// only payload: <c>ShowedOn.Query</c> is what the sort-column allow-list is checked against, so
    /// server and client now derive the query surface from the same place.
    /// </remarks>
    /// <param name="query">
    /// The query being executed, for its sparse per-column capability overrides (#431) and its
    /// <c>columnOrder</c> (#284). Null resolves every capability from the attribute alone and draws the
    /// whole surface by <c>order</c>, which is what a caller with no query in hand wants.
    /// </param>
    /// <param name="sortType">
    /// The type the query's rows are shaped by — an index's projection when one is bound, otherwise
    /// the entity. When supplied, a column with no property on it is reported as non-sortable,
    /// non-filterable and non-listable (#431 M7b).
    /// <para>
    /// This closes a gap between what the client is told and what the server will do. The executor
    /// already skips a sort or a filter on a column absent from the projection — with a warning, and
    /// correctly, since a projection may legitimately be narrower than the model — but the column
    /// metadata did not say so, so the grid drew a sort arrow and a filter cell that silently did
    /// nothing. The capability is a per-<em>query</em> fact, which is exactly why it cannot live on
    /// the model's per-attribute flags: one attribute can be backed by two indexes with different
    /// field sets, and this repository already has that case.
    /// </para>
    /// <para>
    /// Only ever narrows. An absent <paramref name="sortType"/>, or a column that resolves, leaves
    /// the model's answer untouched.
    /// </para>
    /// </param>
    public static IReadOnlyList<QueryColumn> BuildColumns(
        EntityTypeDefinition definition, SparkQuery? query = null, Type? sortType = null,
        IReadOnlySet<string>? indexedFields = null)
        => [.. ApplyColumnOrder(definition.Attributes
            // ⚠️ ShowedOn ALONE decides what ships, and every column that ships is drawn (#264,
            // G-Q4: no ship-but-don't-draw). It is the same predicate the sort allow-list uses, so a
            // sortable attribute always has a column. Per-caller redaction is unaffected — it nulls
            // values on the row, never on this definition.
            .Where(a => a.ShowedOn.HasFlag(EShowedOn.Query)), query?.ColumnOrder)
            .Select(a => new QueryColumn
            {
                Name = a.Name,
                Label = a.Label,
                Description = a.Description,
                DataType = a.DataType,
                Order = a.Order,
                IsArray = a.IsArray,
                CanSort = ColumnCapabilities.CanSort(a, query) && IsBackedByShape(a, sortType, indexedFields),
                CanFilter = ColumnCapabilities.CanFilter(a, query) && IsBackedByShape(a, sortType, indexedFields),
                CanListDistincts = ColumnCapabilities.CanListDistincts(a, query) && IsBackedByShape(a, sortType, indexedFields),
                Query = a.Query,
                ReferenceType = a.ReferenceType,
                LookupReferenceType = a.LookupReferenceType,
                AsDetailType = a.AsDetailType,
                Renderer = a.Renderer,
                RendererOptions = a.RendererOptions,
            })];

    /// <summary>
    /// The query surface in the order the query's <see cref="SparkQuery.ColumnOrder"/> draws it (#284,
    /// D8): listed visible entries first in list order, <c>!</c>-hidden entries dropped, and every
    /// surface attribute the list does not mention appended by (<c>order</c>, name).
    /// </summary>
    /// <remarks>
    /// Only ever narrows and reorders: an entry naming something off <paramref name="surface"/> (a
    /// PO-only attribute, a rights-denied one, a typo) matches nothing and is ignored, so the list can
    /// never surface a column. The append rule is the synchronizer's, so the grid is the same before
    /// and after a sync fills the list in. Without a list the surface keeps today's stable sort by
    /// <c>order</c> alone, byte for byte.
    /// </remarks>
    private static IEnumerable<EntityAttributeDefinition> ApplyColumnOrder(
        IEnumerable<EntityAttributeDefinition> surface, string[]? columnOrder)
    {
        if (columnOrder is null)
            return surface.OrderBy(a => a.Order);

        var remaining = surface.ToList();
        var ordered = new List<EntityAttributeDefinition>(remaining.Count);
        foreach (var entry in ColumnOrderEntry.ParseAll(columnOrder))
        {
            var index = remaining.FindIndex(a => string.Equals(a.Name, entry.Name, StringComparison.OrdinalIgnoreCase));
            if (index < 0) continue;

            if (!entry.Hidden)
                ordered.Add(remaining[index]);
            remaining.RemoveAt(index);
        }

        ordered.AddRange(remaining.OrderBy(a => a.Order).ThenBy(a => a.Name, StringComparer.Ordinal));
        return ordered;
    }

    /// <summary>
    /// Whether the query's row shape actually carries this attribute, resolved exactly as the sort
    /// and filter paths resolve it — through the <c>{Name}Sort</c> companion when one exists.
    /// </summary>
    /// <remarks>
    /// Deliberately the same lookup the enforcement sites use, rather than a second implementation of
    /// "is this column usable". Two implementations would be free to disagree, and the failure that
    /// causes is the one this is here to remove: the client being told one thing and the server doing
    /// another, silently.
    /// <para>
    /// True whenever there is no shape to check against, so this can only ever narrow.
    /// </para>
    /// </remarks>
    /// <remarks>
    /// ⚠️ <paramref name="indexedFields"/> is the half the CLR shape cannot answer. A custom query may
    /// return <c>IRavenQueryable&lt;Commit&gt;</c> over a static index — <c>OfType&lt;T&gt;()</c> back
    /// to the documents is the idiomatic shape — and then the row type is the <b>entity</b>, which
    /// carries every property, while the index map carries only what it selected. The CLR check passes
    /// for a field the index never emits, the column ships sortable, and ordering by it is an
    /// <c>ArgumentException</c>: HTTP 500 for the whole grid.
    /// <para>
    /// Null means "no static index is in play, so nothing to restrict" — a dynamic index is built per
    /// query shape and can never reject a field the query names.
    /// </para>
    /// </remarks>
    private static bool IsBackedByShape(
        EntityAttributeDefinition attribute, Type? sortType, IReadOnlySet<string>? indexedFields)
    {
        if (sortType is null) return true;

        var resolved = QueryExecutor.ResolveSortProperty(sortType, attribute.Name);
        if (sortType.GetCachedProperty(resolved) is null) return false;

        return indexedFields is null || indexedFields.Contains(resolved);
    }

    /// <summary>
    /// Projects mapped rows onto <paramref name="columns"/>, in order.
    /// </summary>
    /// <param name="queryName">Named in the diagnostics below, because the author's question is
    /// always "which query?".</param>
    /// <exception cref="InvalidOperationException">
    /// A row has no id, or two rows share one. Both used to be silent: a null id collapsed the grid
    /// to a single row (<c>DistinctBy</c> treats every null key as equal), and duplicates collided
    /// in a client selection dictionary keyed by id. Neither is recoverable at runtime — a row the
    /// framework cannot name is a row nothing can be done with — so both are authoring errors.
    /// </exception>
    /// <param name="rows">
    /// Rows that have been through <c>RowSecurityGate</c>. The parameter type is the enforcement:
    /// only the gate can produce a <c>SecuredRows</c>, and every framework path that puts rows on
    /// the wire comes through here — so a new row-returning path cannot skip row security without
    /// changing this signature, which is a visible edit rather than a missing line.
    /// </param>
    /// <param name="etags">The document change vector per row id (<see cref="Abstractions.Storage.ISparkSession.GetVersionsAsync"/>); a row
    /// with none (a computed row) carries no etag.</param>
    /// <param name="links">Stamps each row's canonical page path (<c>href</c>, #602); null leaves it off.</param>
    internal static IReadOnlyList<QueryResultItem> Project(
        RowSecurityGate.SecuredRows rows, IReadOnlyList<QueryColumn> columns, string queryName,
        IReadOnlyDictionary<string, string>? etags = null, ISparkEntityLinks? links = null)
    {
        var items = new List<QueryResultItem>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var row in rows.Rows)
        {
            if (string.IsNullOrEmpty(row.Id))
            {
                throw new InvalidOperationException(
                    $"Query '{queryName}' produced a row with no id. Every row must be identifiable: the " +
                    $"grid links, selects and re-loads rows by id, and a row that cannot be named cannot be " +
                    $"acted on. Give the row type a readable 'Id' property — for an index projection, project " +
                    $"the source document's id into it.");
            }

            if (!seen.Add(row.Id))
            {
                throw new InvalidOperationException(
                    $"Query '{queryName}' produced two rows with the id '{row.Id}'. Row ids must be unique " +
                    $"within a result — client-side selection is keyed by id, so duplicates silently collide. " +
                    $"If the rows come from a fan-out index this is a framework bug; if they are computed, the " +
                    $"row type's identity is wrong.");
            }

            // Loops, not LINQ: this runs per cell of every page, and a lambda per cell allocated a closure and a
            // delegate each time (#701, PRD F6).
            var values = new QueryResultItemValue[columns.Count];
            for (var i = 0; i < values.Length; i++)
                values[i] = ToValue(row, columns[i]);

            items.Add(new QueryResultItem
            {
                Id = row.Id,
                Breadcrumb = row.Breadcrumb ?? row.Name,
                Etag = etags is not null && etags.TryGetValue(row.Id, out var etag) ? etag : null,
                Href = links?.DetailPath(row),
                Values = values,
            });
        }

        return items;
    }

    private static QueryResultItemValue ToValue(PersistentObject row, QueryColumn column)
    {
        // Matched by name, as the client's cell lookup did. An attribute absent from this row —
        // projection-only, or dropped by redaction — yields an empty cell rather than a missing key,
        // so a renderer always receives a value object for every declared column.
        var attribute = AttributeNamed(row.Attributes, column.Name);

        if (attribute is null)
            return new QueryResultItemValue { Key = column.Name };

        // An AsDetail column has no flat value by construction — the mapper nulls it and puts the
        // nested object graph on Object/Objects. An ARRAY column projects to the one fact a grid can
        // use without carrying every child: how many (data, so the client owns the wording and its
        // pluralisation). A SINGLE child carries the child itself, because a custom renderer on such
        // a column is documented to receive the nested PersistentObject — the same value it gets on
        // a detail page — and nothing else can stand in for it. Sending null there (#329) painted
        // every such column blank with no error. A rendererless cell is unaffected: it prints
        // Breadcrumb below, which the client's cell pipe tests before it ever looks at Value.
        if (attribute is PersistentObjectAttributeAsDetail asDetail)
        {
            return new QueryResultItemValue
            {
                Key = column.Name,
                Value = column.IsArray ? asDetail.Objects?.Count ?? 0 : asDetail.Object,
                Breadcrumb = asDetail.Object?.Breadcrumb ?? asDetail.Breadcrumb,
            };
        }

        return new QueryResultItemValue
        {
            Key = column.Name,
            // A single Reference carries the target id as its value; surfacing it separately lets a
            // cell link without knowing that convention.
            Value = attribute.Value,
            ObjectId = column.ReferenceType is not null && !column.IsArray
                ? attribute.Value?.ToString()
                : null,
            Breadcrumb = attribute.Breadcrumb,
            Breadcrumbs = attribute.Breadcrumbs,
            // A file cell's url is signed as it is written (SparkFileUrls.SignCell), for this row's document (#700 D15).
            FileOwner = attribute.Value is SparkFile or IEnumerable<SparkFile> ? (row.ObjectTypeId, row.Id!) : null,
        };
    }

    /// <summary>The first attribute with this name (ordinal), as <c>FirstOrDefault</c> found it.</summary>
    private static PersistentObjectAttribute? AttributeNamed(IReadOnlyList<PersistentObjectAttribute> attributes, string name)
    {
        for (var i = 0; i < attributes.Count; i++)
        {
            if (string.Equals(attributes[i].Name, name, StringComparison.Ordinal))
                return attributes[i];
        }
        return null;
    }
}

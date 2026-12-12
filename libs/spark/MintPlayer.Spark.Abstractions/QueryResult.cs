namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// What a query returns: the column metadata once, then one lightweight row per result.
/// </summary>
/// <remarks>
/// Rows used to be full <see cref="PersistentObject"/>s, which meant every row carried a complete
/// copy of the attribute metadata — label, dataType, rules, renderer options, and for an AsDetail
/// attribute the whole nested object graph — that the client already held from
/// <c>GET /spark/types</c> and never read off the row. Beyond the payload, it conflated two things
/// that are not the same: a <b>row is a projection</b>, and a <b>persistent object is a document</b>.
/// <para>
/// The separation is what makes composed rows safe. A row was never claimed to be a document, so
/// nothing is entitled to treat a posted row id as verified: every mutating path re-materializes
/// from the id through the same load path a detail page uses, and re-applies security there. That
/// is why row ids can be treated as hostile input without an integrity token on the wire.
/// </para>
/// </remarks>
public sealed class QueryResult
{
    /// <summary>The column metadata for every row in <see cref="Items"/>, sent once.</summary>
    public required IReadOnlyList<QueryColumn> Columns { get; init; }

    public required IReadOnlyList<QueryResultItem> Items { get; init; }

    /// <summary>Rows matching the query after filtering, before paging.</summary>
    public required int TotalItems { get; init; }

    public required int Skip { get; init; }
    public required int Take { get; init; }

    /// <summary>Presentation hints for the result as a whole. See <see cref="QueryResultItem"/>.</summary>
    public IReadOnlyDictionary<string, string>? TypeHints { get; init; }

    /// <summary>
    /// Actions withheld for this result, by name. Null or empty means every action the caller has
    /// the right to is offered.
    /// <para>
    /// Set from the entity's <c>OnDisableActionsAsync</c> hook, called with a query target when the
    /// query executes (#460, D13). The action catalogue is per type and is never told which query is
    /// on screen, so this is where a per-query answer travels. The same hook is asked again when an
    /// action is submitted from this query, and a disabled action is refused with <c>403</c>.
    /// </para>
    /// </summary>
    public IReadOnlyList<string>? DisabledActions { get; init; }

    /// <summary>
    /// What the entity's <c>OnDisableActionsAsync</c> hook said about this query for its page (#735), beside what it
    /// withheld: each is drawn as a <c>&lt;bs-alert&gt;</c> above the grid. Omitted when there are none.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PageNotification>? Notifications { get; init; }
}

/// <summary>
/// One column of a query result — the metadata the client needs to draw a cell, hoisted out of the
/// per-row attributes it used to be repeated on.
/// </summary>
public sealed class QueryColumn
{
    public required string Name { get; init; }

    public TranslatedString? Label { get; init; }
    /// <summary>Help text for the column header's [i] tooltip (#348); carried from the attribute.</summary>
    public TranslatedString? Description { get; init; }
    public string DataType { get; init; } = "string";
    public int Order { get; init; }
    public bool IsArray { get; init; }

    /// <summary>
    /// Whether the grid draws a sort affordance for this column. Resolved per request from the
    /// query's override then the attribute, defaulting to <see langword="true"/>.
    /// </summary>
    /// <remarks>
    /// This replaced an <c>IsSortable</c> that carried <see cref="EntityAttributeDefinition.IsSortable"/>
    /// — the AsDetail drag-reorder flag — and was therefore <see langword="false"/> for every scalar
    /// column while the grid hard-coded every column sortable anyway. Nothing on either side read it.
    /// <para>
    /// Resolved onto the column rather than written back onto the attribute: attributes are handed
    /// out by reference from a singleton model loader, and a per-caller answer written there leaks
    /// process-wide — a bug this repo has already shipped once.
    /// </para>
    /// </remarks>
    public bool CanSort { get; init; } = true;

    /// <summary>Whether the grid draws a filter cell for this column. Resolved as <see cref="CanSort"/> is.</summary>
    public bool CanFilter { get; init; } = true;

    /// <summary>
    /// Whether this column's distinct values may be listed. When <see langword="false"/> and
    /// <see cref="CanFilter"/> is true, the grid offers a free-text filter instead of a value list.
    /// </summary>
    public bool CanListDistincts { get; init; } = true;

    /// <summary>The query backing a Reference column, by name — the client's option source.</summary>
    public string? Query { get; init; }

    public string? ReferenceType { get; init; }
    public string? LookupReferenceType { get; init; }
    public string? AsDetailType { get; init; }

    /// <summary>A registered custom renderer's name, and whatever configuration it declared.</summary>
    public string? Renderer { get; init; }
    public Dictionary<string, object>? RendererOptions { get; init; }

    /// <summary>Presentation hints for every cell in this column. See <see cref="QueryResultItem"/>.</summary>
    public IReadOnlyDictionary<string, string>? TypeHints { get; init; }
}

/// <summary>
/// One row: an id, a display string, and a value per column.
/// </summary>
/// <remarks>
/// Deliberately too weak to act on. A row carries no attribute metadata and no <c>can</c> block,
/// because neither can be trusted from a projection — a computed row has no document behind it to
/// re-judge. Anything that mutates re-loads by <see cref="Id"/> first. It does carry its document's
/// <see cref="Etag"/> (#467, D14), which is not a judgement but a version, so a delete from the grid
/// can say which version it saw.
/// <para>
/// <b>Type hints</b> are an open, string-keyed presentation side-channel, merged column → item →
/// value with later winning. There is no registry and no validation, which is the point: an
/// application adds its own keys without a framework change. Keys are lower-cased once, here, so a
/// client never has to try two spellings.
/// </para>
/// </remarks>
public sealed class QueryResultItem
{
    /// <summary>
    /// The row's identity, never null and unique within a result — enforced when the result is
    /// built, because a null or duplicate id silently collapses a grid rather than failing.
    /// </summary>
    public required string Id { get; init; }

    /// <summary>
    /// What to show when the row is named rather than tabulated — a reference picker's selected
    /// value, the first column's link text. Resolved server-side so those surfaces need no second
    /// fetch.
    /// </summary>
    public string? Breadcrumb { get; init; }

    /// <summary>
    /// The row's canonical page path (#602), as <see cref="PersistentObject.Href"/>. <see langword="null"/> for a row of a
    /// type without a page of its own (an embedded or computed row).
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Href { get; init; }

    /// <summary>
    /// The change vector of the document behind this row — the document's, also for an index
    /// projection (#467, D14). A delete from the grid sends it back; a row changed since is a 409.
    /// Null for a row with no document behind it.
    /// </summary>
    public string? Etag { get; init; }

    public required IReadOnlyList<QueryResultItemValue> Values { get; init; }

    /// <summary>Presentation hints for the whole row (conditional colouring, an extra class).</summary>
    public IReadOnlyDictionary<string, string>? TypeHints { get; init; }
}

/// <summary>One cell.</summary>
public sealed class QueryResultItemValue
{
    /// <summary>The <see cref="QueryColumn.Name"/> this value belongs to.</summary>
    public required string Key { get; init; }

    /// <summary>
    /// The value, typed as JSON rather than stringified.
    /// </summary>
    /// <remarks>
    /// A deliberate divergence from the framework this design follows, which sends the whole wire as
    /// strings and re-types client-side from the column. Spark already converts to JSON-typed values
    /// on the way out, so stringifying would <em>add</em> machinery, lose date and number fidelity,
    /// and churn every renderer for nothing.
    /// </remarks>
    public object? Value { get; init; }

    // The four fields below are left out of the response when they are null (docs/stj_source_generation_PRD.md D11): most
    // cells have none of them, and writing them as null was a fifth of a page's bytes. Clients read an absent field as null.

    /// <summary>For a reference cell: the target document's id, so a link needs no second lookup.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? ObjectId { get; init; }

    /// <summary>For a reference cell: the target's display string. For an array reference, see
    /// <see cref="Breadcrumbs"/>.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Breadcrumb { get; init; }

    /// <summary>Resolved display labels per referenced id, for a multi-reference cell.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, string?>? Breadcrumbs { get; init; }

    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, string>? TypeHints { get; init; }

    /// <summary>
    /// For a cell holding stored files (#700 D15): the type and id of the row's document, so the response serializer can
    /// sign each file's <c>url</c> as it does for a persistent object. Never written to the wire.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore]
    internal (Guid ObjectTypeId, string EntityId)? FileOwner { get; init; }
}

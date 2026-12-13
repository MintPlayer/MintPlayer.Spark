namespace MintPlayer.Spark.Abstractions;

/// <summary>An entity type (persistent object) of the model: its CLR type, attributes, tabs, groups and sub-queries.</summary>
public sealed class EntityTypeDefinition
{
    /// <summary>
    /// The type's stable id, used on the wire (<c>/spark/po/{id}</c>). A library fixes the ids of what
    /// it ships, and an application file cannot override them, so a delta leaves <c>id</c> out.
    /// </summary>
    public required Guid Id { get; set; }

    /// <summary>
    /// The type's name, its identity across layers: an application file with the name of a type a
    /// library ships is a delta on that type. Also the key prefix of its translations (<c>model.{name}.label</c>).
    /// </summary>
    public required string Name { get; set; }
    /// <summary>
    /// The type's display name (#467, D6; formerly <c>description</c>). In the model file an optional
    /// translation key; resolved at load from <c>model.{Name}.label</c>, else the humanized name.
    /// </summary>
    public TranslatedString? Label { get; set; }
    /// <summary>
    /// The CLR type this definition maps to — the anchor of the entity pipeline (load, query,
    /// save, row security). <see langword="null"/> for a JSON-only virtual type: a page that
    /// exists in the model but not in the database, served exclusively through
    /// <c>OnLoadAsync(id, parent)</c> on a <c>{Name}Actions</c> class (resolved by name, and
    /// scaffolding its object via <c>IManager.GetPersistentObjectAsync</c> instead of loading one).
    /// Everything document-shaped 404s for such a type.
    /// </summary>
    public string? ClrType { get; set; }
    /// <summary>
    /// Where the type's lifecycle runs: <c>server</c> (the default, by its <c>{Name}Actions</c> class) or <c>client</c> (in
    /// the browser, by the client actions the app registers). Only a JSON-only virtual type can run on the client. It
    /// tells <c>--spark-verify-model</c> that the type's refresh triggers are the client actions' <c>onRefresh</c>, which
    /// it cannot read (#813).
    /// </summary>
    public ETypeRunsOn? RunsOn { get; set; }
    /// <summary>
    /// Optional URL-friendly alias for this entity type.
    /// Used as an alternative to the GUID in URLs (e.g., /po/car instead of /po/{guid}).
    /// If not set, auto-generated from Name by lowercasing.
    /// </summary>
    public string? Alias { get; set; }

    /// <summary>
    /// Whether an object's URL carries the slug of its breadcrumb (<c>/po/song/Songs%2F23/a-sky-full-of-stars</c>), #602.
    /// <c>null</c> (the default) and <c>true</c> mean yes; <c>false</c> leaves it out, for a type whose breadcrumb holds
    /// text that should not end up in URLs, browser history and logs. A URL with a slug then 301s to the bare one.
    /// </summary>
    public bool? Slug { get; set; }

    /// <summary>
    /// The URL template of this type's detail page, instead of <c>po/{type}/{id}/{slug}</c> (#602, tier b), e.g.
    /// <c>songs/{id}/{slug}</c>. Placeholders: <c>{type}</c> (the alias, else the id), <c>{id}</c> (required) and
    /// <c>{slug}</c> (optional, last segment only). Links, the sitemap, search and the server's 301s follow it; the app
    /// declares the matching client route with <c>sparkObjectRoute({ type, path })</c>. <c>null</c> keeps the default.
    /// </summary>
    public string? Route { get; set; }

    /// <summary>
    /// Whether the current caller may open a single object of this type — the <c>Read</c> right,
    /// answered per request rather than stored in the model.
    /// </summary>
    /// <remarks>
    /// The catalogue is gated on <c>Query</c>, deliberately: it is a list of things you may LIST.
    /// The client also uses it to decide whether a reference renders as a link, and that is a
    /// different question — a type granted Query but not Read produced a clickable reference that
    /// refused on arrival, while the grid's own first column correctly gated on Read. Carrying the
    /// answer here makes both agree without the client asking per type.
    /// <para>
    /// Not persisted: <c>null</c> in a model file, filled in on the way out. It is per-caller, so
    /// storing it would be meaningless and misleading.
    /// </para>
    /// </remarks>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public bool? CanRead { get; set; }
    /// <summary>
    /// The definitions of this type's AsDetail row types, so a client can render their columns
    /// without resolving them from the <c>Query</c>-gated catalogue.
    /// </summary>
    /// <remarks>
    /// An AsDetail row type frequently has no rights of its own — a row is edited through its
    /// parent, so nobody grants <c>Query/{RowType}</c>. The client resolved the row type out of the
    /// catalogue, which is <c>Query</c>-scoped, so those types were absent and the table rendered
    /// with <b>no columns at all</b>: headers gone, rows reduced to an action cell (#385).
    /// <para>
    /// Gated on the <b>parent's</b> right, which is the same gate that already ships the row
    /// schema: <c>EntityMapper.ScaffoldFrom</c> stamps every row in <c>attr.Objects</c> with its
    /// type's attributes — labels, data types and validation rules included — with no permission
    /// check on the row type. This carries the same information for the case that path cannot
    /// reach, an empty collection.
    /// </para>
    /// <para>
    /// ⚠️ Pruned, not copied wholesale. <c>QueryType</c>, <c>IndexName</c>, <c>Queries</c> and
    /// <c>Alias</c> are cleared on the embedded copy: those are the projection-and-query surface
    /// <c>PRD-SecurityAudit.md</c> names as worth withholding, and no client needs them to draw a
    /// detail table.
    /// </para>
    /// <para>
    /// Not persisted: <c>null</c> in a model file, filled in on the way out, per-caller — exactly
    /// as <see cref="CanRead"/>. <c>ModelSynchronizer</c> writes definitions back to disk, so a
    /// property that serialized by default would round-trip nested copies into every model file,
    /// permanently.
    /// </para>
    /// </remarks>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public EntityTypeDefinition[]? DetailTypes { get; set; }
    /// <summary>
    /// The CLR type name of the projection type used for RavenDB index queries.
    /// Set when a projection class has [FromIndex] attribute linking to an index for this entity.
    /// Example: "Demo.Data.VCar"
    /// </summary>
    public string? QueryType { get; set; }
    /// <summary>
    /// The name of the entity's default RavenDB index — the [DefaultIndex]-elected (or sole)
    /// projection-bearing index, written by the synchronizer. Load-bearing at runtime: the PO-list
    /// path queries through it, and a query without its own indexName falls back to it.
    /// Example: "Cars_Overview"
    /// </summary>
    public string? IndexName { get; set; }
    /// <summary>
    /// Breadcrumb template: literal text plus <c>{AttributeName}</c> placeholders. A scalar
    /// placeholder renders its value; a reference placeholder renders the referenced entity's
    /// breadcrumb (resolved recursively). Authored against the collection type's property names.
    /// Example: <c>"{ParkedCar} ({Coordinates})"</c>. Source of truth: <c>[Breadcrumb]</c> attribute,
    /// else a value preserved in the model JSON, else a synthesized default.
    /// </summary>
    public string? Breadcrumb { get; set; }
    /// <summary>
    /// Whether every <c>{…}</c> placeholder in <see cref="Breadcrumb"/> is present on the
    /// <see cref="QueryType"/> projection. <c>null</c> means satisfiable / not applicable
    /// (no projection); <c>false</c> means the breadcrumb needs the collection document
    /// (the list path must batch-load collection docs to render it). Only persisted when
    /// <c>false</c>, so satisfiable types add no JSON noise.
    /// </summary>
    public bool? BreadcrumbProjectionSatisfiable { get; set; }
    /// <summary>
    /// Whether adding or removing a row of this type in an <c>AsDetail</c> grid asks the server
    /// first. <see langword="null"/> or <see langword="false"/> — the default — keeps the purely
    /// client-side behaviour: New pushes a blank row, Delete splices it out, and the parent's save
    /// is the first the server hears of either.
    /// </summary>
    /// <remarks>
    /// Set it on the <b>row type's own</b> model file, not on the parent's attribute: the type that
    /// owns the hooks owns the decision, and one setting then governs every grid the type appears
    /// in.
    /// <para>
    /// Turning it on buys two distinct things, and the second is the one that matters. The first is
    /// the hooks — <c>OnNewAsync</c> to default a new row, and the delete hook to refuse or react.
    /// The second is that <c>New/{Type}</c> and <c>Delete/{Type}</c> become answerable questions:
    /// the endpoints enforce them, so a caller poking the API directly is refused rather than
    /// silently obeyed.
    /// </para>
    /// <para>
    /// ⚠️ For an embedded type the round-trip writes nothing. The row lives inside its parent's
    /// document, so the hook is ceremony — a place to validate, default, veto or audit — and the
    /// row appears or disappears for real only when the parent is saved. An implementation that
    /// touches the database from these hooks is writing outside the parent's unit of work.
    /// </para>
    /// <para>
    /// ⚠️ The endpoints are not, by themselves, the enforcement point. A caller who skips them and
    /// saves the parent with a row added or removed reaches the same end state, so the parent's
    /// save must apply the same rights by comparing the incoming collection against the stored one.
    /// </para>
    /// <para>
    /// That last point is also what keeps this flag out of the model hash, which covers only
    /// <c>name</c>, <c>clrType</c>, <c>alias</c>, <c>queryType</c> and <c>indexName</c>. Save-time
    /// enforcement must <b>not</b> read this flag: it applies to every embedded collection whether
    /// or not the round-trip is on. Were the rights check conditional on it, editing this one
    /// unhashed line on a deployed model would switch the check off, and the flag would belong in
    /// the hash instead.
    /// </para>
    /// </remarks>
    public bool? ServerSideRowLifecycle { get; set; }

    /// <summary>
    /// RavenDB revisions for this type's collection (#460, T10) — hand-written in the model JSON and
    /// preserved by model synchronization. Applied by the History package at startup, merged into the
    /// database record's revisions configuration (other collections and the default are kept).
    /// <see langword="null"/> leaves the collection's configuration to whoever owns the database.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public EntityRevisionsDefinition? Revisions { get; set; }

    /// <summary>
    /// How long a new document of this type lives (JSON: <c>"d.hh:mm:ss"</c>, e.g. <c>"7.00:00:00"</c>) —
    /// hand-written in the model JSON and preserved by model synchronization. A new document stored without
    /// an <c>ExpiresAtUtc</c> gets <c>now + expiresAfter</c>; past it the document is hidden from every
    /// read and RavenDB deletes it at its next sweep. The CLR type must implement <c>IExpiring</c>.
    /// <see langword="null"/>: documents expire only when code sets <c>ExpiresAtUtc</c>.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public TimeSpan? ExpiresAfter { get; set; }

    /// <summary>
    /// Live updates (<c>docs/guide-live-updates.md</c>): a detail page of this type subscribes over the one
    /// <c>/spark/live</c> socket and refreshes when the document changes, through the same read path, row
    /// security and attribute rights as <c>/spark/po/load</c>. Opt-in per type.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool Live { get; set; }

    /// <summary>
    /// What AI agents connected through MCP may do with this type (MCP PRD D6), as <c>"Read"</c> or
    /// <c>"Read, Write"</c> — hand-written in the model JSON and preserved by model synchronization. The
    /// default, <see cref="EAgentPermission.None"/>, keeps the type away from agents altogether. It narrows
    /// and never widens: an agent still needs the user's own <c>security.json</c> rights, the application's
    /// agent permissions and the user's grant. <c>Write</c> without <c>Read</c> refuses startup.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public EAgentPermission AgentPermissions { get; set; }

    /// <summary>
    /// How a detail page of this type describes itself to search engines and link previews
    /// (<c>docs/spark_ssr_PRD.md</c> D12): hand-written in the model JSON and preserved by model
    /// synchronization. Absent, the page keeps the breadcrumb as its title and is <c>noindex</c>.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public EntityTypeSeo? Seo { get; set; }

    /// <summary>
    /// Whether and how this type takes part in Spark search (<c>docs/spark_search_PRD.md</c> D1): in-app search,
    /// browser search suggestions and the search index. Hand-written in the model JSON and preserved by model
    /// synchronization. Absent, the type is not searchable.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public EntityTypeSearch? Search { get; set; }

    /// <summary>The tabs of the detail page, matched across layers by <c>name</c>.</summary>
    public AttributeTab[] Tabs { get; set; } = [];

    /// <summary>The groups (sections) attributes are placed in, matched across layers by <c>name</c>.</summary>
    public AttributeGroup[] Groups { get; set; } = [];

    /// <summary>The type's attributes (fields), matched across layers by <c>name</c>.</summary>
    public EntityAttributeDefinition[] Attributes { get; set; } = [];
    /// <summary>
    /// The queries displayed as related query tables (sub-queries) on the detail page. Each entry
    /// names a SparkQuery that accepts parent context, by alias or id, and may override that query's
    /// selection mode and parent reference for this parent (#460, D17). In the model file an entry is
    /// a bare alias or an object; see <see cref="SparkSubQuery"/>.
    /// </summary>
    public SparkSubQuery[] Queries { get; set; } = [];

    /// <summary>
    /// A shallow copy, for a request that must present this definition differently without
    /// changing it for everyone.
    /// </summary>
    /// <remarks>
    /// <c>ModelLoader</c> is a singleton and hands every request references into one mutable
    /// graph, so mutating a definition in place is a permanent, process-wide,
    /// first-caller-wins change. This exists so a per-request projection is one obvious call
    /// rather than a hand-written field-by-field copy that silently drops the next property
    /// somebody adds.
    /// <para>
    /// Shallow: <c>Attributes</c>, <c>Tabs</c> and <c>Groups</c> are shared with the original.
    /// Replace an array wholesale on the copy; never mutate one through it.
    /// </para>
    /// </remarks>
    public EntityTypeDefinition ShallowCopy() => (EntityTypeDefinition)MemberwiseClone();
}

/// <summary>
/// The model's revisions settings for one entity type (#460, T10). Mirrors RavenDB's
/// <c>RevisionsCollectionConfiguration</c>: <c>Enabled = false</c> is <c>Disabled = true</c>; the
/// rest map one to one. Unset limits keep every revision.
/// </summary>
public sealed class EntityRevisionsDefinition
{
    /// <summary>Whether RavenDB keeps revisions of this collection.</summary>
    public bool Enabled { get; set; }

    /// <summary>At least this many revisions are kept per document; older ones may be deleted.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public long? MinimumRevisionsToKeep { get; set; }

    /// <summary>Revisions younger than this are kept (JSON: <c>"d.hh:mm:ss"</c>, e.g. <c>"90.00:00:00"</c>).</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public TimeSpan? MinimumRevisionAgeToKeep { get; set; }

    /// <summary>Whether a document's revisions go when the document is deleted (a hard delete).</summary>
    public bool PurgeOnDelete { get; set; }
}

/// <summary>
/// The model's SEO mapping for one entity type (<c>docs/spark_ssr_PRD.md</c> D12). The page's title is the
/// object's breadcrumb; the rest names attributes of the presented object, so a value the caller may not
/// read is absent from the page as it is from <c>/spark/po/load</c>.
/// </summary>
public sealed class EntityTypeSeo
{
    /// <summary>Whether a readable object's page may be indexed (<c>robots: index</c>); otherwise <c>noindex</c>.</summary>
    public bool Indexable { get; set; }

    /// <summary>
    /// A boolean attribute that must be true too for one object's page to be indexed, e.g. a playlist's <c>IsPublic</c>:
    /// the type is indexable, a private object of it is not. Absent, every readable object of an indexable type is.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? IndexableWhen { get; set; }

    /// <summary>The schema.org <c>@type</c> of the page's JSON-LD, e.g. <c>MusicRecording</c>; absent, no JSON-LD.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? SchemaType { get; set; }

    /// <summary>The attribute whose value is the meta and Open Graph description.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Description { get; set; }

    /// <summary>The attribute whose value is the Open Graph image URL.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Image { get; set; }

    /// <summary>More JSON-LD members, schema.org property → attribute name, e.g. <c>{ "datePublished": "Released" }</c>.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, string>? Properties { get; set; }
}

/// <summary>
/// The model's search settings for one entity type (<c>docs/spark_search_PRD.md</c> D1). A hit is always shown as
/// the caller may see it: the label is rendered from the row the query path returns, so a value the caller may not
/// read never reaches a suggestion.
/// </summary>
public sealed class EntityTypeSearch
{
    /// <summary>Whether objects of this type are found by search. A <c>search</c> block without it is not searchable.</summary>
    public bool Enabled { get; set; }

    /// <summary>
    /// How a hit is shown in suggestions and results, in the breadcrumb template syntax (<c>{Attribute}</c>
    /// placeholders), e.g. <c>"{Title} — {Artist}"</c>. Absent, the type's breadcrumb.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Label { get; set; }

    /// <summary>
    /// The attributes whose text is searched, besides the label. Absent, only the attributes the label uses.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string[]? Fields { get; set; }

    /// <summary>Whether a search tolerates typos for this type. Absent, the application's default (on).</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public bool? Fuzzy { get; set; }
}

/// <summary>One attribute of an entity type: a field shown, edited and validated on its pages.</summary>
public sealed class EntityAttributeDefinition
{
    /// <summary>The attribute's stable id. Fixed by a library for what it ships; an application file cannot override it.</summary>
    public required Guid Id { get; set; }

    /// <summary>The CLR property name; the attribute's identity across layers.</summary>
    public required string Name { get; set; }

    /// <summary>
    /// The attribute's display name: an optional translation key, resolved at load from
    /// <c>model.{Type}.attributes.{Name}.label</c>, else the humanized name.
    /// </summary>
    public TranslatedString? Label { get; set; }
    /// <summary>
    /// Help text for the person filling in or reading this attribute, rendered by the client as an
    /// [i] tooltip beside the label (#348). Presentational: not part of the model hash, so it can be
    /// authored and translated by hand. The English text is seeded on synchronize from a
    /// <c>[Description]</c> attribute or the property's <c>///</c> summary when either exists; the
    /// other languages are author-owned. Unlike <see cref="EntityTypeDefinition.Label"/>,
    /// which is the page heading, this is explanatory prose.
    /// </summary>
    public TranslatedString? Description { get; set; }
    /// <summary>
    /// The value's kind, which picks the editor and renderer: <c>string</c>, <c>MultiLineString</c>,
    /// <c>number</c>, <c>decimal</c>, <c>boolean</c>, <c>date</c>, <c>datetime</c>, <c>color</c>,
    /// <c>image</c>, <c>TranslatedString</c>, <c>Reference</c> or <c>AsDetail</c>.
    /// </summary>
    public string DataType { get; set; } = "string";

    /// <summary>Whether a value is required; validated on save, by the server.</summary>
    public bool IsRequired { get; set; }

    /// <summary>Whether the attribute is shown but not editable. Enforced: the server never writes a value a client sends for it.</summary>
    public bool IsReadOnly { get; set; }

    /// <summary>The position among the type's attributes: column order in a grid, field order on the detail page.</summary>
    public int Order { get; set; }

    /// <summary>For a Reference attribute: the name of the query that lists the items to pick from.</summary>
    public string? Query { get; set; }
    /// <summary>
    /// For reference attributes, specifies the target entity type's CLR type name.
    /// </summary>
    public string? ReferenceType { get; set; }
    /// <summary>
    /// For AsDetail attributes, specifies the nested entity type's CLR type name.
    /// </summary>
    public string? AsDetailType { get; set; }
    /// <summary>
    /// When true, the attribute represents an array/collection of AsDetail objects (e.g., CarreerJob[]).
    /// When false (default), the attribute represents a single AsDetail object (e.g., Address?).
    /// </summary>
    public bool IsArray { get; set; }
    /// <summary>
    /// For array AsDetail attributes, controls how items are edited.
    /// "modal" (default) opens a dialog; "inline" edits directly in the table row.
    /// </summary>
    public string? EditMode { get; set; }
    /// <summary>
    /// For Reference attributes, controls how the value is picked in the PO-edit UI.
    /// <see cref="EReferenceDisplayType.Modal"/> renders a readonly textbox with a "…" button that
    /// opens a searchable modal grid; <see cref="EReferenceDisplayType.Dropdown"/> (or null/default)
    /// renders a <c>&lt;bs-select&gt;</c>. Hand-set in the model JSON and preserved across synchronize
    /// (like <see cref="EditMode"/>). Only meaningful when <see cref="DataType"/> is "Reference".
    /// </summary>
    public EReferenceDisplayType? ReferenceDisplayType { get; set; }
    /// <summary>
    /// For Reference attributes (single or array): when true, the picker offers <b>Add new</b>, a popup
    /// form for a new object of the referenced type, built by that type's <c>OnNewAsync</c> and created
    /// on the popup's Save; its id becomes the value (single) or is appended to it (array). Hand-set in
    /// the model JSON and preserved across synchronize (like <see cref="ReferenceDisplayType"/>).
    /// <para>
    /// Not a write gate, so not structural: the create still needs the caller's <c>New</c> right on the
    /// referenced type, and a caller without it is sent the flag as false.
    /// </para>
    /// </summary>
    public bool? CanAddNewReference { get; set; }
    /// <summary>
    /// For a Reference with <see cref="CanAddNewReference"/>: the name of a String attribute of the
    /// referenced type that <b>Add new</b> prefills with the text in the picker's search box, before the
    /// type's <c>OnNewAsync</c> runs (which may change or lock it). It only prefills: the popup's Save
    /// validates it like any value. Hand-set and preserved across synchronize; startup refuses a name
    /// the referenced type does not declare as a writable String.
    /// </summary>
    public string? DefaultAttribute { get; set; }
    /// <summary>
    /// For array AsDetail attributes and lists of plain values, when true the rows / items can be
    /// drag-reordered in the PO-edit UI (order = array position). Set by <c>[Sortable]</c> via the
    /// synchronizer. Null/absent for non-sortable attributes. Only meaningful when
    /// <see cref="IsArray"/> is true and <see cref="DataType"/> is not "Reference".
    /// </summary>
    public bool? IsSortable { get; set; }
    /// <summary>
    /// Whether a query grid offers to sort by this column, and whether the server accepts a
    /// caller-supplied sort on it. Absent means capable.
    /// </summary>
    /// <remarks>
    /// Distinct from <see cref="IsSortable"/>, which is the AsDetail drag-reorder flag and has
    /// nothing to do with column sorting — the two were conflated in hand-authored model files
    /// before this existed (#431).
    /// <para>
    /// This is <b>enforcement</b>, not decoration: <c>QueryExecutor</c> refuses a sort on a column
    /// whose resolved value is <see langword="false"/>, silently, because a distinguishable refusal
    /// is itself an oracle. A column named in the query's own <c>sortColumns</c> is exempt — the
    /// server chose that ordering, the caller did not.
    /// </para>
    /// <para>
    /// Hand-set in the model JSON and never written by the synchronizer. <b>Nullable on purpose</b>:
    /// a non-nullable <c>bool</c> would serialize <c>false</c> onto every attribute of every model
    /// file and break the synchronize fixed point.
    /// </para>
    /// </remarks>
    public bool? CanSort { get; set; }
    /// <summary>
    /// Whether a query grid draws a filter cell for this column, and whether the server accepts
    /// <c>includes</c>/<c>excludes</c> for it. Absent means capable. Enforced, and silently, for the
    /// same reason as <see cref="CanSort"/>.
    /// </summary>
    public bool? CanFilter { get; set; }
    /// <summary>
    /// Whether this column's distinct values may be enumerated. Absent means capable.
    /// </summary>
    /// <remarks>
    /// Separate from <see cref="CanFilter"/> because listing a column's values is a far stronger
    /// disclosure than filtering by a value the caller already holds: someone who knows an account
    /// number may legitimately filter by it while having no business reading every account number in
    /// the system. <c>false</c> with <see cref="CanFilter"/> true yields a free-text filter cell
    /// instead of a value list.
    /// </remarks>
    public bool? CanListDistincts { get; set; }
    /// <summary>
    /// When set to anything but <see cref="ERefreshTrigger.None"/>, changing this attribute's value
    /// asks the server to reshape the object: the client posts the in-progress object to
    /// <c>/spark/po/{objectTypeId}/refresh</c> and the entity's actions class receives
    /// <c>OnRefreshAsync</c>, which may toggle <see cref="IsRequired"/>, <see cref="IsReadOnly"/> and
    /// <see cref="ShowedOn"/>, rewrite <see cref="Rules"/>, replace an attribute's selectable
    /// options, or set dependent values. The value decides <i>when</i> the client sends it — see
    /// <see cref="ERefreshTrigger"/>. Absent (<see langword="null"/>) means <see cref="ERefreshTrigger.None"/>.
    /// <para>
    /// Hand-set in the model JSON and preserved across synchronize (like <see cref="EditMode"/> and
    /// <see cref="ReferenceDisplayType"/>). Deliberately absent from
    /// <see cref="PersistentObjectAttribute"/>: the flag never travels on the wire object, so a
    /// client cannot claim a trigger the model did not declare.
    /// </para>
    /// </summary>
    public ERefreshTrigger? TriggersRefresh { get; set; }
    /// <summary>
    /// For LookupReference attributes, specifies the lookup reference type name.
    /// Example: "CarStatus", "CarBrand"
    /// </summary>
    public string? LookupReferenceType { get; set; }
    /// <summary>
    /// When false, this attribute exists only in the projection type (e.g., computed by index).
    /// Not present in the collection entity. Used for list views only.
    /// </summary>
    public bool? InCollectionType { get; set; }
    /// <summary>
    /// When false, this attribute exists only in the collection type (not projected by the index).
    /// Used for detail/edit views only.
    /// </summary>
    public bool? InQueryType { get; set; }
    /// <summary>
    /// Controls on which pages the attribute should be displayed.
    /// Query = shown in list views, PersistentObject = shown in detail/edit views, None = drawn
    /// nowhere (still shipped on the PersistentObject; an action can show it per object through the
    /// runtime <see cref="PersistentObjectAttribute.ShowedOn"/>).
    /// Default is both (Query | PersistentObject).
    /// </summary>
    public EShowedOn ShowedOn { get; set; } = EShowedOn.Query | EShowedOn.PersistentObject;
    /// <summary>Validation rules checked on save, on the server, in order.</summary>
    public ValidationRule[] Rules { get; set; } = [];
    /// <summary>
    /// References an AttributeGroup.Id to assign this attribute to a group.
    /// When null, the attribute is placed in a default (ungrouped) section.
    /// </summary>
    public Guid? Group { get; set; }
    /// <summary>
    /// Number of grid columns this attribute spans. Defaults to 1 when not specified.
    /// On a dashboard, 2 takes two columns and 3 or more the whole row. On an object page and its form,
    /// 3 or more takes the whole row, with the label above: for a list with many columns.
    /// </summary>
    public int? ColumnSpan { get; set; }
    /// <summary>
    /// Optional renderer name that tells the frontend which custom component to use
    /// for read-only display (detail page and query list).
    /// Example: "video-player", "color-swatch", "markdown"
    /// </summary>
    public string? Renderer { get; set; }
    /// <summary>
    /// Optional configuration for the renderer (passed as-is to the frontend component).
    /// Example: { "width": 480, "height": 270, "autoplay": false }
    /// </summary>
    public Dictionary<string, object>? RendererOptions { get; set; }
    /// <summary>
    /// The accept list, size and count limits, image variants and delivery of a <c>BinaryFile</c> or
    /// <c>Image</c> attribute (#700). Hand-authored, preserved by the synchronizer, and structural (hashed).
    /// </summary>
    public SparkFileOptions? FileOptions { get; set; }

    /// <summary>
    /// Sent to clients for a <c>BinaryFile</c>/<c>Image</c> attribute (#700 M9): <see langword="true"/> when its property holds a
    /// stored file (<c>SparkFile</c>/<c>SparkImage</c>, or a list of them), which is uploaded; <see langword="false"/> when it is a
    /// string holding a URL. The catalogue sets it on its per-caller copy from the CLR property; it is not part of the model file
    /// (never written while false, and overwritten whatever a model file says).
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool StoresFile { get; set; }

    /// <summary>
    /// A member-wise copy, for a per-caller view of the attribute (attribute rights mark an
    /// Edit-denied attribute read-only for one caller). Shallow, like
    /// <see cref="EntityTypeDefinition.ShallowCopy"/>: the loader hands definitions out by reference
    /// from a singleton, so a per-caller change is made on a copy and never through the original.
    /// </summary>
    public EntityAttributeDefinition ShallowCopy() => (EntityAttributeDefinition)MemberwiseClone();
}

/// <summary>A tab of the detail page; groups name the tab they are placed on.</summary>
public sealed class AttributeTab
{
    /// <summary>The tab's stable id, referenced by a group's <c>tab</c>. Fixed by a library for what it ships; an application file cannot override it.</summary>
    public required Guid Id { get; set; }

    /// <summary>The tab's name; its identity across layers.</summary>
    public required string Name { get; set; }

    /// <summary>The tab's caption: an optional translation key, resolved at load from <c>model.{Type}.tabs.{Name}.label</c>, else the humanized name.</summary>
    public TranslatedString? Label { get; set; }

    /// <summary>The tab's position among the type's tabs.</summary>
    public int Order { get; set; }
    /// <summary>
    /// Number of columns for the grid layout within this tab.
    /// </summary>
    public int? ColumnCount { get; set; }
}

/// <summary>A titled section of the detail page; attributes name the group they are placed in.</summary>
public sealed class AttributeGroup
{
    /// <summary>The group's stable id, referenced by an attribute's <c>group</c>. Fixed by a library for what it ships; an application file cannot override it.</summary>
    public required Guid Id { get; set; }

    /// <summary>The group's name; its identity across layers.</summary>
    public required string Name { get; set; }

    /// <summary>The group's caption: an optional translation key, resolved at load from <c>model.{Type}.groups.{Name}.label</c>, else the humanized name.</summary>
    public TranslatedString? Label { get; set; }
    /// <summary>
    /// References an AttributeTab.Id to assign this group to a tab.
    /// When null, the group is placed on the first/default tab.
    /// </summary>
    public Guid? Tab { get; set; }

    /// <summary>The group's position within its tab.</summary>
    public int Order { get; set; }
}

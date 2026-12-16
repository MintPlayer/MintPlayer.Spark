namespace MintPlayer.Spark.Abstractions;

/// <summary>The application's navigation menu (<c>App_Data/programUnits.json</c>): groups of menu entries.</summary>
public sealed class ProgramUnitsConfiguration
{
    /// <summary>The menu's groups, matched across layers by <c>id</c>.</summary>
    public ProgramUnitGroup[] ProgramUnitGroups { get; set; } = [];
}

/// <summary>A titled group of menu entries.</summary>
public sealed class ProgramUnitGroup
{
    /// <summary>The group's stable id; its identity across layers.</summary>
    public required Guid Id { get; set; }

    /// <summary>The group's caption.</summary>
    public required TranslatedString Name { get; set; }

    /// <summary>A Bootstrap Icons name, e.g. <c>bi-house</c>.</summary>
    public string? Icon { get; set; }

    /// <summary>The group's position in the menu.</summary>
    public int Order { get; set; }

    /// <summary>
    /// Rights the caller needs to see any of the group's entries, each <c>Action/Target</c> as in security.json, e.g.
    /// <c>NewPcbDesign/Drawing</c>. They come on top of each entry's own right, and every one must be held. Use them to
    /// show a group to some users only, e.g. a feature that only administrators see until it is finished.
    /// </summary>
    public string[]? Rights { get; set; }

    /// <summary>The group's entries.</summary>
    public ProgramUnit[] ProgramUnits { get; set; } = [];
}

/// <summary>One menu entry: opens a query, an entity type's list or page, or a URL.</summary>
public sealed class ProgramUnit
{
    /// <summary>The entry's stable id; its identity across layers.</summary>
    public required Guid Id { get; set; }

    /// <summary>The entry's caption.</summary>
    public required TranslatedString Name { get; set; }

    /// <summary>A Bootstrap Icons name, e.g. <c>bi-house-door</c>.</summary>
    public string? Icon { get; set; }

    /// <summary>
    /// What this unit opens. Canonical values (the loader normalizes case and validates the
    /// matching target field is present):
    /// <list type="bullet">
    ///   <item><c>"query"</c> — the query named by <see cref="QueryId"/>.</item>
    ///   <item><c>"persistentObject"</c> — the entity type named by
    ///   <see cref="PersistentObjectId"/>: its default list when <see cref="ObjectId"/> is absent,
    ///   or that specific object's page when present.</item>
    ///   <item><c>"url"</c> — the address in <see cref="Url"/>, a page of this application or another site.</item>
    /// </list>
    /// </summary>
    public required string Type { get; set; }

    /// <summary>For a <c>query</c> unit: the id of the query to open.</summary>
    public Guid? QueryId { get; set; }

    /// <summary>For a <c>persistentObject</c> unit: the id of the entity type to open.</summary>
    public Guid? PersistentObjectId { get; set; }

    /// <summary>
    /// For a <c>persistentObject</c> unit: the id of the specific object to open — the menu entry
    /// becomes a deep link to one page (<c>/po/{type}/{objectId}</c>). For a virtual type's
    /// composed page the id is any stable string the application chooses; the type's Actions
    /// class receives it as <c>OnLoadAsync</c>'s id argument and may ignore it. Absent means the
    /// type's default list.
    /// </summary>
    public string? ObjectId { get; set; }

    /// <summary>
    /// For a <c>url</c> unit: an app path (<c>/merge-queue/setup</c>, below the application's base; query and
    /// fragment allowed) or an absolute <c>http</c>/<c>https</c> URL. Anything else (another scheme, whitespace,
    /// <c>\</c>, credentials) refuses startup and <c>--spark-verify-model</c>. A link into the application opens
    /// in the same tab through the router, any other in a new tab. The only part of the menu in the model hash:
    /// a changed address refuses startup outside Development until <c>--spark-synchronize-model</c> records it.
    /// Deliberately its own field rather than an overload of <see cref="ObjectId"/> — one string with two
    /// meanings fails the obviousness test.
    /// </summary>
    public string? Url { get; set; }

    /// <summary>The entry's position within its group.</summary>
    public int Order { get; set; }

    /// <summary>
    /// Rights the caller needs to see this entry, each <c>Action/Target</c> as in security.json, e.g.
    /// <c>NewPcbDesign/Drawing</c>. They come on top of the right the entry's target demands (Query for a query, Read
    /// for an entity type), and every one must be held. A url entry, which demands no right of its own, can be hidden
    /// this way too.
    /// </summary>
    public string[]? Rights { get; set; }

    /// <summary>
    /// Optional URL-friendly alias for this program unit's target.
    /// If set, the frontend navigation will use this alias instead of the GUID.
    /// </summary>
    public string? Alias { get; set; }
}

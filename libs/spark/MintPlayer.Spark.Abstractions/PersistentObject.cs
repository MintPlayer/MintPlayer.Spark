using System.Diagnostics.CodeAnalysis;
using MintPlayer.Spark.Abstractions.ClientOperations;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MintPlayer.Spark.Abstractions;

public sealed class PersistentObject : IDisablable
{
    private readonly List<PersistentObjectAttribute> _attributes = [];

    public string? Id { get; set; }
    public required string Name { get; set; }
    [System.Text.Json.Serialization.JsonConverter(typeof(ObjectTypeIdJsonConverter))]
    public required Guid ObjectTypeId { get; set; }
    public string? Breadcrumb { get; set; }

    /// <summary>
    /// The object's canonical page path, e.g. <c>/po/song/Songs%2F23/a-sky-full-of-stars</c> (#602), from
    /// <see cref="Links.ISparkEntityLinks"/>. Set on the way out by the read path and the create/update results;
    /// <see langword="null"/> for a new or embedded object, which has no page of its own.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Href { get; set; }

    /// <summary>
    /// The object this one is nested inside, for an AsDetail row being refreshed.
    /// <see langword="null"/> for a top-level object, which is the usual case.
    /// <para>
    /// A refresh triggered from inside a detail grid runs against the <em>row's</em> type — a change
    /// to <c>CarreerJob.ProfessionId</c> reaches <c>CarreerJobActions.OnRefreshAsync</c>, not the
    /// owning <c>PersonActions</c> — because the hook that owns a type's shape is that type's own.
    /// The row rarely has enough context to decide anything on its own, though, so it is handed its
    /// parent here.
    /// </para>
    /// <para>
    /// Read-only context: nothing the handler does to the parent is applied. The parent is scaffolded
    /// from the model like everything else, so the values on it are the caller's and the metadata is
    /// the server's.
    /// </para>
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public PersistentObject? Parent { get; set; }

    /// <summary>
    /// Per-row action affordances (#236 G5), computed only when the type has a row rule. Lets the
    /// generic UI avoid rendering an Edit/Delete button for a row the caller may read but not
    /// mutate (which would 404). Null means "no per-row information" — clients fall back to the
    /// type-level permissions from <c>GET /spark/permissions/{type}</c>, so this is fully
    /// backward-compatible.
    /// <para>
    /// Invariant (#243): each value is the intersection of the caller's type-level right and the
    /// row rule — the block never claims more than <c>GET /spark/permissions/{type}</c> would.
    /// A row rule can only narrow type-level rights, never widen them, which is what makes it
    /// safe for clients to let a present block override the type-level answer.
    /// </para>
    /// </summary>
    public PersistentObjectPermissions? Can { get; set; }

    private List<string>? _disabledActions;

    /// <summary>
    /// Actions withheld for THIS object, by name — built-in (<c>Edit</c>, <c>Save</c>,
    /// <c>Delete</c>) and custom alike. Null or empty means every action the caller has the right to
    /// is offered.
    /// <para>
    /// <c>POST /spark/actions/list</c> is a type-level catalogue — it is never told which row is
    /// open — so an action that only applies to some rows cannot be filtered there. This is where
    /// the per-row answer travels instead. It is filled by the actions class's
    /// <c>OnDisableActionsAsync</c> hook when the page loads (#460, D13), and the same hook is asked
    /// again when an action is submitted: a disabled action is refused with <c>403</c>, so this is
    /// no longer only an affordance.
    /// </para>
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? DisabledActions => _disabledActions;

    /// <summary>
    /// Deliberately an explicit implementation: the only caller is the framework, handing this object
    /// to <c>OnDisableActionsAsync</c>. See <see cref="IDisablable"/>.
    /// </summary>
    void IDisablable.DisableActions(params string[] actionNames)
    {
        if (actionNames is null || actionNames.Length == 0)
            return;

        _disabledActions ??= [];

        foreach (var name in actionNames)
        {
            if (!string.IsNullOrWhiteSpace(name) && !_disabledActions.Contains(name, StringComparer.OrdinalIgnoreCase))
                _disabledActions.Add(name);
        }
    }

    private List<PageNotification>? _notifications;

    /// <summary>
    /// What the hooks said about this object for the page it is shown on (#735): each is drawn as a
    /// <c>&lt;bs-alert&gt;</c> above the create, detail or edit page. Output only: getter-only, so a posted object
    /// never sets it. Omitted when there are none.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PageNotification>? Notifications => _notifications;

    /// <summary>
    /// Public, unlike <c>DisableActions</c>: any hook holding the object may say something on its page
    /// (<c>OnLoadAsync</c>, <c>OnNewAsync</c>, <c>OnRefreshAsync</c>, <c>OnDisableActionsAsync</c>).
    /// See <see cref="IDisablable.AddNotification(TranslatedString, NotificationKind)"/>.
    /// </summary>
    public void AddNotification(TranslatedString message, NotificationKind kind = NotificationKind.Info)
    {
        ArgumentNullException.ThrowIfNull(message);
        (_notifications ??= []).Add(new PageNotification(message, kind));
    }

    /// <inheritdoc cref="AddNotification(TranslatedString, NotificationKind)"/>
    public void AddNotification(string message, NotificationKind kind = NotificationKind.Info)
        => AddNotification(TranslatedString.Create(message), kind);

    /// <summary>
    /// Read-side facts an add-on attaches to a loaded object (an interceptor's
    /// <c>OnAfterLoadAsync</c>, through <see cref="Interceptors.LoadContext"/>), keyed by the add-on's
    /// own name — e.g. Contributions marks each row of a <c>[Contribution]</c> property with
    /// <c>{"contribution": {"own": true}}</c> when the caller wrote the version shown. Omitted when
    /// empty. Server-written only: the framework never reads it from a posted object, and clients
    /// never send it back (ng-spark keeps it out of the save payload).
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, object?>? Metadata { get; set; }

    /// <summary>
    /// Optimistic-concurrency token. Populated by the server on read (RavenDB's change
    /// vector for the underlying entity). Clients should echo the value back on update —
    /// if the server's current change vector differs, the update is rejected with HTTP 409.
    /// Null on create and when the caller doesn't opt in.
    /// </summary>
    public string? Etag { get; set; }

    /// <summary>
    /// The attributes on this PersistentObject. Read-only after construction —
    /// mutation goes through <see cref="AddAttribute"/> (framework-internal) or
    /// <see cref="PersistentObjectAttribute.CloneAndAdd"/>.
    /// </summary>
    /// <remarks>
    /// The <c>init</c> setter routes incoming arrays through <see cref="AddAttribute"/>
    /// so that <see cref="PersistentObjectAttribute.Parent"/> is always set — whether
    /// callers construct via object-initializer (<c>new PersistentObject { Attributes = [...] }</c>),
    /// STJ deserializes off the wire, or framework code scaffolds from schema.
    /// </remarks>
    public IReadOnlyList<PersistentObjectAttribute> Attributes
    {
        get => _attributes;
        init
        {
            _attributes.Clear();
            if (value is null) return;
            foreach (var attribute in value)
                AddAttribute(attribute);
        }
    }

    /// <summary>
    /// Looks up an attribute by name. Throws <see cref="KeyNotFoundException"/>
    /// if no attribute with that name is on this PO.
    /// </summary>
    /// <remarks>
    /// ⚠️ <b>An attribute the caller's rights removed at construction (D13a) does not throw.</b> It answers
    /// a detached attribute that belongs to no list: a write to it is a silent no-op and a read gives
    /// null. That keeps a hook that fills a page for every caller (<c>obj["Provider"].Value = …</c>)
    /// working for a caller who may not see the attribute. A hook that has to <em>know</em> whether the
    /// attribute is there asks <see cref="TryGetAttribute"/>.
    /// </remarks>
    public PersistentObjectAttribute this[string name]
        => _attributes.FirstOrDefault(a => a.Name == name)
           ?? (_pruned?.Contains(name) == true ? new PersistentObjectAttribute { Name = name, Parent = this } : null)
           ?? throw new KeyNotFoundException($"Attribute '{name}' not on PersistentObject '{Name}'.");

    /// <summary>
    /// The attribute named <paramref name="name"/>, or false when it is not on this object — never
    /// declared, or removed for the caller by their attribute rights. The honest read for a hook.
    /// </summary>
    public bool TryGetAttribute(string name, [NotNullWhen(true)] out PersistentObjectAttribute? attribute)
    {
        attribute = _attributes.FirstOrDefault(a => a.Name == name);
        return attribute is not null;
    }

    /// <summary>The attributes construction removed for the caller; see the indexer.</summary>
    private HashSet<string>? _pruned;

    /// <summary>
    /// The request this object was presented for (a per-request token), or null when it never was:
    /// built with <c>new</c>, by a system construction, or read off the wire. The boundary net reads it
    /// (D13a).
    /// </summary>
    internal object? PresentedFor { get; set; }

    /// <summary>
    /// Removes the attributes in <paramref name="refused"/> and remembers their names, so writes to
    /// them through the indexer become no-ops.
    /// </summary>
    internal void PruneAttributes(IReadOnlySet<string> refused)
    {
        for (var i = _attributes.Count - 1; i >= 0; i--)
        {
            if (!refused.Contains(_attributes[i].Name))
                continue;
            (_pruned ??= new HashSet<string>(StringComparer.Ordinal)).Add(_attributes[i].Name);
            _attributes.RemoveAt(i);
        }
    }

    /// <summary>
    /// Single mutation point for the attributes collection. Sets the child's
    /// <see cref="PersistentObjectAttribute.Parent"/> back-reference and appends
    /// to the backing list. Called by framework code (EntityMapper, SyncActionHandler),
    /// by <see cref="PersistentObjectAttribute.CloneAndAdd"/>, and by the
    /// <see cref="Attributes"/> init setter (the path for object-initializer and
    /// JSON-deserialization construction).
    /// </summary>
    internal void AddAttribute(PersistentObjectAttribute attribute)
    {
        attribute.Parent = this;
        _attributes.Add(attribute);
    }

    /// <summary>
    /// Drops every attribute <paramref name="keep"/> rejects. The counterpart to
    /// <see cref="AddAttribute"/>, for framework code that scaffolds a PO from schema and then
    /// needs to narrow it — notably the replication sync path, where a partial update must carry
    /// only the attributes it actually updates, so that everything else keeps its stored value.
    /// </summary>
    internal void RetainAttributes(Func<PersistentObjectAttribute, bool> keep)
    {
        ArgumentNullException.ThrowIfNull(keep);
        for (var i = _attributes.Count - 1; i >= 0; i--)
        {
            if (!keep(_attributes[i]))
                _attributes.RemoveAt(i);
        }
    }
}

/// <summary>Per-row action affordances attached to a <see cref="PersistentObject"/>. See
/// <see cref="PersistentObject.Can"/>.</summary>
public sealed class PersistentObjectPermissions
{
    public bool Edit { get; set; }
    public bool Delete { get; set; }
}

[JsonConverter(typeof(PersistentObjectAttributeJsonConverter))]
public class PersistentObjectAttribute
{
    public string? Id { get; set; }
    public required string Name { get; set; }
    public TranslatedString? Label { get; set; }
    /// <summary>
    /// The attribute's value. Assigning it does <b>not</b> mark the attribute as changed: the server sets it on every
    /// load, so a marking setter would report every loaded value as an edit. To set a value as an edit (a client
    /// filling in a New object, a test), call <see cref="SetValue{T}"/>; for a default, <see cref="SetOriginalValue{T}"/>.
    /// A value assigned here is dropped on save for an attribute that a per-row rule hides from the caller.
    /// </summary>
    public object? Value { get; set; }
    public string DataType { get; set; } = "string";
    public bool IsArray { get; set; }
    public bool IsRequired { get; set; }
    public bool IsReadOnly { get; set; }
    public bool IsValueChanged { get; set; }
    public int Order { get; set; }
    public string? Query { get; set; }
    public string? Breadcrumb { get; set; }

    /// <summary>
    /// For <see cref="DataType"/> == "Reference" with <see cref="IsArray"/> = true: the
    /// resolved display label per referenced id (id → breadcrumb), so clients can render
    /// a chip per selected reference without a second round-trip. The single-reference
    /// counterpart is <see cref="Breadcrumb"/>. Null when there are no resolved labels.
    /// </summary>
    public Dictionary<string, string?>? Breadcrumbs { get; set; }

    /// <summary>
    /// Where this attribute is drawn, for this object. Starts as the model's <c>showedOn</c>; an action
    /// changes it per object in <c>OnLoadAsync</c>, <c>OnNewAsync</c> and <c>OnRefreshAsync</c> (Vidyano's
    /// <c>Visibility</c>, #264 G-Q3). The usual shape: the model says <see cref="EShowedOn.None"/>, and the
    /// action sets <see cref="EShowedOn.PersistentObject"/> when the object's state calls for the field.
    /// The client draws from this value, from the first render on.
    /// <para>
    /// ⚠️ Layout only, never a write gate: a caller can still post a value for an attribute that is not
    /// drawn, and it is validated and written. Protect a field with <see cref="IsReadOnly"/> or a deny.
    /// </para>
    /// </summary>
    public EShowedOn ShowedOn { get; set; } = EShowedOn.Query | EShowedOn.PersistentObject;

    /// <summary>
    /// The help text (the form's (i) hint), copied from the model's translated <c>description</c>. It travels on
    /// the object because a retry prompt's form is drawn from the object's attributes alone, not from the types
    /// list (a virtual type usually has no read grant). Null when the model has none: no (i).
    /// </summary>
    public TranslatedString? Description { get; set; }

    /// <summary>
    /// Whether the picker offers <b>Add new</b> for this object (the model's <c>canAddNewReference</c>),
    /// already narrowed to the caller: false when they may not create the referenced type. A hook may
    /// switch it off per object. Presentation only; the create checks <c>New</c> itself.
    /// <para>
    /// It travels on the object for the same reason as <see cref="Description"/>: a retry prompt's form is
    /// drawn from the object alone. The referenced type does not travel: <c>/spark/po/new</c> derives it
    /// from the owner type and this attribute's name, so the client never names it.
    /// </para>
    /// </summary>
    public bool CanAddNewReference { get; set; }

    /// <summary>
    /// The LookupReference whose values this attribute takes (the model's <c>lookupReferenceType</c>). It travels on
    /// the object for the same reason as <see cref="Description"/>: without it a retry prompt drew a text box where
    /// the choices belong. Written only when set.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LookupReferenceType { get; set; }

    public ValidationRule[] Rules { get; set; } = [];
    public Guid? Group { get; set; }
    public string? Renderer { get; set; }
    public Dictionary<string, object>? RendererOptions { get; set; }

    /// <summary>
    /// The selectable values for this attribute, when a refresh hook has replaced them.
    /// <see langword="null"/> — the normal case — means "unchanged": the client keeps whatever the
    /// attribute's own source gave it, a query for a Reference or <c>/spark/lookupref</c> for a
    /// LookupReference.
    /// <para>
    /// This is the one piece of option data that travels on the wire, and it exists because
    /// narrowing a dropdown in response to another field is otherwise inexpressible: the attribute
    /// carries only <see cref="Query"/>, the <em>name</em> of a query, and re-pointing that name
    /// does not tell the client anything changed. An empty (non-null) list means "no options",
    /// which is a legitimate outcome and distinct from null.
    /// </para>
    /// </summary>
    public IReadOnlyList<PersistentObjectAttributeOption>? Options { get; set; }

    /// <summary>
    /// The PersistentObject that owns this attribute. Set by
    /// <see cref="PersistentObject.AddAttribute"/>; never null once an attribute
    /// has been added to a PO. Not serialized (would create a JSON cycle).
    /// </summary>
    [JsonIgnore]
    public PersistentObject Parent { get; internal set; } = null!;

    /// <summary>
    /// The value as <typeparamref name="T"/>.
    /// </summary>
    /// <remarks>
    /// ⚠️ A value that arrived from a client is a <see cref="JsonElement"/>, not the CLR type the
    /// attribute's <c>dataType</c> names — the wire converter stores the element verbatim, and only
    /// the save path maps it onto an entity. <see cref="Convert.ChangeType(object, Type)"/> throws
    /// <see cref="InvalidCastException"/> on one ("Object must implement IConvertible"), so this
    /// unwraps first. Without that, the obvious way to read an attribute inside a hook threw for
    /// every hook that ran against a submitted object — refresh most of all, whose entire input is
    /// submitted — while the same call worked in a unit test that assigned a plain string. The
    /// shipped samples use <c>Value?.ToString()</c> and so never met it.
    /// <para>
    /// A conversion that is genuinely impossible still throws, exactly as before. Silence there
    /// would hide a real mistake.
    /// </para>
    /// </remarks>
    public T? GetValue<T>()
    {
        var raw = Value is JsonElement element ? Unwrap(element) : Value;
        if (raw is null) return default;
        if (raw is T typed) return typed;

        var target = Nullable.GetUnderlyingType(typeof(T)) ?? typeof(T);
        return Convert.ChangeType(raw, target, CultureInfo.InvariantCulture) is T converted ? converted : default;
    }

    /// <summary>The CLR value behind a wire element, or null for JSON null.</summary>
    private static object? Unwrap(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.String => element.GetString(),
        JsonValueKind.Number => element.TryGetInt64(out var l) ? l : element.GetDouble(),
        JsonValueKind.True or JsonValueKind.False => element.GetBoolean(),
        JsonValueKind.Null or JsonValueKind.Undefined => null,
        // An object or array has no scalar reading; hand back its text rather than guess.
        _ => element.GetRawText(),
    };

    /// <summary>
    /// Sets the value <b>as an edit</b>: the attribute is marked
    /// <see cref="IsValueChanged"/>, so the save path treats it as something the user changed.
    /// <para>
    /// For a value a hook supplies rather than the user — a default on a newly constructed object —
    /// use <see cref="SetOriginalValue{T}"/> instead. The distinction is not cosmetic: a default
    /// written through this method makes an object dirty before the user has touched it, so adding
    /// a row and abandoning it leaves the parent falsely modified.
    /// </para>
    /// </summary>
    public void SetValue<T>(T? value)
    {
        Value = value;
        IsValueChanged = true;
    }

    /// <summary>
    /// Sets the value <b>as a default</b>: the attribute is left clean, exactly as if the value had
    /// come from the database. This is the primitive a construction hook wants — the value shows up
    /// in the form, but the object is not dirty until the user actually edits something.
    /// </summary>
    /// <remarks>
    /// Deliberately does not clear <see cref="IsValueChanged"/> if it is already set. Defaulting is
    /// something you do to a fresh attribute; silently un-dirtying one that a previous hook marked
    /// would make the order in which hooks run load-bearing and invisible.
    /// </remarks>
    public void SetOriginalValue<T>(T? value) => Value = value;

    /// <summary>
    /// Deep-copies this attribute under a new name (and optional new label), adds
    /// the clone to the same <see cref="Parent"/> PO's attributes, and returns it
    /// for inline mutation. The clone's <see cref="Id"/> is cleared,
    /// <see cref="IsValueChanged"/> is reset, and <see cref="Value"/> is nulled.
    /// <see cref="Rules"/> and <see cref="RendererOptions"/> are deep-copied so
    /// mutation on the clone does not bleed to the source attribute.
    /// </summary>
    /// <exception cref="InvalidOperationException">
    /// Thrown if this attribute has not yet been attached to a PO (no <see cref="Parent"/>).
    /// </exception>
    public PersistentObjectAttribute CloneAndAdd(string name, TranslatedString? label = null)
    {
        if (Parent is null)
            throw new InvalidOperationException(
                "CloneAndAdd requires the source attribute to be attached to a PersistentObject.");

        var clone = (PersistentObjectAttribute)MemberwiseClone();
        clone.Parent = null!;                                      // cleared; AddAttribute will set it on the target
        clone.Id = null;                                           // new attribute, server issues Id on persistence
        clone.Name = name;
        if (label is not null) clone.Label = label;
        clone.Value = null;
        clone.IsValueChanged = false;
        clone.Rules = Rules is { Length: > 0 } ? [.. Rules] : [];  // array: value-copy
        clone.RendererOptions = RendererOptions is null            // dict: value-copy
            ? null
            : new Dictionary<string, object>(RendererOptions);

        Parent.AddAttribute(clone);
        return clone;
    }
}

/// <summary>
/// Attribute variant for <c>DataType == "AsDetail"</c>: instead of a flat scalar value,
/// holds one (or many, when <see cref="PersistentObjectAttribute.IsArray"/> is true) fully
/// scaffolded nested <see cref="PersistentObject"/>(s) that mirror the CLR entity type
/// the detail attribute points at (e.g. <c>Person.Address</c>, <c>Person.Jobs[]</c>).
/// The nested PO carries the full attribute metadata — Rules, Renderer, Label, DataType —
/// so UIs can render a proper form per detail row rather than guessing from a flat dict.
/// </summary>
public sealed class PersistentObjectAttributeAsDetail : PersistentObjectAttribute
{
    /// <summary>
    /// For <see cref="PersistentObjectAttribute.IsArray"/> = <c>false</c>: the single nested
    /// PO (or <c>null</c> when the CLR field is null). The mapper always scaffolds this on
    /// <c>GetPersistentObjectAsync</c> so UIs can start from an empty-but-structured form.
    /// </summary>
    public PersistentObject? Object { get; set; }

    /// <summary>
    /// For <see cref="PersistentObjectAttribute.IsArray"/> = <c>true</c>: the nested PO
    /// collection. Each element is a fully scaffolded PO for the detail entity type.
    /// <c>null</c> before the populate phase runs; never <c>null</c> afterward (empty list
    /// instead).
    /// </summary>
    public IReadOnlyList<PersistentObject>? Objects { get; set; }

    /// <summary>
    /// CLR type name of the nested entity (e.g. <c>"HR.Entities.Address"</c>), copied from
    /// the schema's <see cref="EntityAttributeDefinition.AsDetailType"/> at scaffold time.
    /// Carried on the attribute itself so the inverse path can instantiate the right type
    /// during recursion without re-resolving the outer entity's schema.
    /// </summary>
    public string? AsDetailType { get; set; }
}

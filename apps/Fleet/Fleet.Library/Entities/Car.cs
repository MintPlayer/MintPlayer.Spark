using System.Drawing;
using MintPlayer.Spark.History;
using MintPlayer.Spark.Abstractions;

namespace Fleet.Entities;

/// <summary>
/// Demonstrates <see cref="GenerateIndexAttribute"/>: the <c>Cars_Overview</c> index and its <c>VCar</c>
/// index entity are generated into the <em>Fleet app</em> project, while this entity stays in the lean
/// library. Nothing here references anything generated — that is what keeps the library free of index types,
/// so it can be referenced for replication without dragging them along.
/// </summary>
/// <remarks>
/// <see cref="IAuditCreated"/> (#271): <c>CreatedBy</c> and <c>CreatedAt</c> are generated into this partial
/// type and stamped by History on create. The row-level auth hook in CarActions restricts non-admin callers
/// to the cars they created by <c>CreatedBy</c>.
/// </remarks>
[GenerateIndex]
public partial class Car : IAuditCreated
{
    /// <summary>Unique identifier of this vehicle record, assigned automatically when it is created.</summary>
    public Id<Car> Id { get; set; }

    /// <summary>
    /// <see cref="SearchAttribute"/> makes this full-text searchable AND gives it a <c>LicensePlateSort</c>
    /// companion. Both, from one attribute: an analyzed field is tokenized, so ordering on it is meaningless,
    /// and the companion is the repair.
    /// </summary>
    [Search]
    public string LicensePlate { get; set; } = string.Empty;

    /// <summary>Searchable, and the reason the companion exists: model names contain spaces.</summary>
    [Search]
    public string Model { get; set; } = string.Empty;
    /// <summary>Model year of the vehicle, as stated on its registration.</summary>
    public int Year { get; set; }

    /// <summary>
    /// When the vehicle was registered, in the registering country's <em>local</em> time. The offset is
    /// data, not presentation: a Brussels registration is <c>+02:00</c> and a Seattle one is <c>-08:00</c>,
    /// and losing that loses which country's morning it was.
    /// <para>
    /// Demonstrates the <c>DateTimeOffset</c> treatment. No attribute is needed — the type is its own
    /// trigger. The generator emits a <c>RegisteredAtRaw</c> wrapper into <c>VCar</c> because RavenDB
    /// flattens a <c>DateTimeOffset</c> to its UTC equivalent whenever it becomes a scalar index field,
    /// and a projection would otherwise hand back <c>+00:00</c>. Ordering still runs on the real field,
    /// where the UTC-normalised instant is exactly what makes a sort across mixed offsets chronological.
    /// </para>
    /// </summary>
    public DateTimeOffset RegisteredAt { get; set; }
    /// <summary>Exterior paint colour of the vehicle.</summary>
    public Color? Color { get; set; }
    /// <summary>Colour of the vehicle's interior upholstery and trim.</summary>
    public Color? InteriorColor { get; set; }
    /// <summary>Link to a promotional video of the vehicle; hidden while the vehicle is reported stolen.</summary>
    public string? PromoVideoUrl { get; set; }

    /// <summary>Current fleet status of the vehicle: <c>InUse</c>, <c>OnParking</c>, <c>InMaintenance</c> or <c>Stolen</c>.</summary>
    [LookupReference(typeof(LookupReferences.CarStatus))]
    public string? Status { get; set; }

    /// <summary>Manufacturer brand of the vehicle, chosen from the list of known car brands.</summary>
    [LookupReference(typeof(LookupReferences.CarBrand))]
    public string? Brand { get; set; }

    /// <summary>
    /// Police report reference, demanded once the vehicle is reported stolen.
    /// <para>
    /// Hidden and optional in the model; <c>CarActions.OnRefreshAsync</c> reveals it and makes it
    /// required when <see cref="Status"/> becomes <c>Stolen</c>. That is the whole point of the
    /// sample — the model declares the resting shape, the hook declares how the shape responds.
    /// </para>
    /// <see cref="IgnoreForIndexAttribute"/> because no grid filters or sorts on it, matching
    /// <see cref="Manager"/>.
    /// </summary>
    [IgnoreForIndex]
    public string? PoliceReportNumber { get; set; }

    /// <summary>
    /// Id of the Person (replicated from HR) acting as fleet manager for this vehicle.
    /// Demo field — exercises the inverse-path reference round-trip end-to-end: client
    /// sets the id, round-trip re-fetch resolves the breadcrumb via the Person
    /// replication collection.
    /// </summary>
    /// <para>
    /// <see cref="IgnoreForIndexAttribute"/> keeps it out of the generated index while leaving it a full
    /// member of the model — the opposite trade-off to <see cref="IgnorePropertyAttribute"/> below. A grid
    /// never filters or sorts by it, so indexing it would only cost index size and re-indexing work.
    /// </para>
    [Reference(typeof(Fleet.Replicated.Person))]
    [IgnoreForIndex]
    public Id<Fleet.Replicated.Person>? Manager { get; set; }

    /// <summary>
    /// Free-text description maintained in multiple languages. Exercises the inverse-path
    /// TranslatedString per-language merge behavior — a partial update that carries only
    /// <c>{ en: "…" }</c> must preserve the existing <c>fr</c> / <c>nl</c> entries rather
    /// than overwriting the whole value.
    /// </summary>
    /// <para>
    /// Also demonstrates the <c>TranslatedString</c> fan-out: the generated index cannot sort or search a
    /// dictionary, so it emits one <c>Description_{lang}</c> field per language in
    /// <c>App_Data/culture.json</c>, mapped from <c>Description.Translations["{lang}"]</c>.
    /// </para>
    public TranslatedString? Description { get; set; }

    /// <summary>
    /// ETag returned by the external vehicle-registry sync, stored so a later run can skip a
    /// record that hasn't changed upstream.
    /// <para>
    /// Demo field for <see cref="IgnorePropertyAttribute"/>: it is persisted by RavenDB like any
    /// other property, but it is pure infrastructure — no place on a form or in a grid, and a
    /// client must never be able to write it. A get-only property would not work here, because
    /// the sync job has to assign it; that is exactly the gap <c>[IgnoreProperty]</c> fills.
    /// Note that no attribute for it appears in <c>App_Data/Model/Car.json</c>.
    /// </para>
    /// </summary>
    [IgnoreProperty]
    public string? RegistrySyncEtag { get; set; }

    /// <summary>
    /// The vehicle's maintenance history — the sample for the server-side row lifecycle (#386).
    /// </summary>
    /// <remarks>
    /// <see cref="IgnoreForIndexAttribute"/> for the same reason as <see cref="Manager"/>:
    /// no grid filters or sorts on the history, so indexing an embedded
    /// collection would cost index size and re-indexing work to answer a question nobody asks.
    /// </remarks>
    [IgnoreForIndex]
    public List<Entities.ServiceEntry> ServiceEntries { get; set; } = [];

    /// <summary>Photos of the vehicle — the sample for a list of images (#700): resized variants, reorder, drag and drop.</summary>
    [IgnoreForIndex]
    public List<SparkImage> Photos { get; set; } = [];

    /// <summary>The registration certificate, as a PDF — the sample for a single binary file (#700).</summary>
    [IgnoreForIndex]
    public SparkFile? RegistrationDocument { get; set; }
}

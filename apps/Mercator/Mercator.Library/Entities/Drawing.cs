using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// What snapping does with a shared vertex (docs/mercator_PRD.md D11): linked shares the node, as Pythagoras does;
/// free copies the coordinate, as AutoCAD does.
/// </summary>
public enum LineworkMode
{
    Linked,
    Free,
}

/// <summary>
/// One drawing a user owns (docs/mercator_PRD.md §3). This document holds what the generic Spark pages show; the
/// content (tables and entities) is in <see cref="DrawingContent"/> and its <see cref="DrawingChunk"/>s beside it, which
/// only the editor's endpoints read and write (D13, D14).
/// </summary>
/// <remarks>
/// The owner is <see cref="IAuditCreated.CreatedBy"/>: History stamps it on the create and keeps it on every later save,
/// so ownership needs no field of its own (D26). Only the owner opens a drawing until Stage 4.
/// </remarks>
public partial class Drawing : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>The horizontal coordinate system as an EPSG code (D6). New drawings use Lambert 72 (EPSG:31370).</summary>
    public string Crs { get; set; } = "EPSG:31370";

    /// <summary>The vertical datum as an EPSG code, such as EPSG:5710 (Ostend height, TAW/DNG); empty when there is none.</summary>
    public string? VerticalDatum { get; set; } = "EPSG:5710";

    /// <summary>Linked (Pythagoras) or free (AutoCAD) linework (D11).</summary>
    public LineworkMode Linework { get; set; } = LineworkMode.Linked;

    /// <summary>
    /// A drawing or a style drawing (styles PRD D23). Set when the drawing is made and never changed: a style drawing's
    /// layers are items, and a plan's are not. A style drawing is owner-only like any drawing and counts against the
    /// quota; only the starter (<c>MercatorStarter</c>, D46) is shared.
    /// </summary>
    [LookupReference(typeof(LookupReferences.MercatorDrawingKind))]
    public LookupReferences.EMercatorDrawingKind Kind { get; set; }

    /// <summary>The number of entities.</summary>
    // As the editor counts them, for the list: the server never parses a record (D32), so an import's cells state their
    // entities and a save states the new total. Nothing caps it (D33).
    public long EntityCount { get; set; }

    /// <summary>The stored size of the tables and entities in bytes, against the storage quota (D29).</summary>
    public long ContentBytes { get; set; }

    /// <summary>The library a PCB symbol or footprint is listed under. A drawing has none.</summary>
    // docs/mercator_pcb_PRD.md D6, §5.4 L8: set at the create and changed through the update. The server never reads a record
    // (D32), so the part's library is a column of its own, as the entity count is. Not on the drawing's form, which a survey
    // drawing shares: Spark has no per-object visibility.
    public string? Library { get; set; }

    // The built-in part a PCB symbol or footprint was copied from, as source/library:name (PCB PRD D8, §5.4 L8): set at the
    // create and never changed, so a second copy of a component reuses the part, and the parts page marks what is copied.
    public string? Upstream { get; set; }

    // The version of the built-in part the copy was made from, or last updated to (#903, D28): the pack build's hash of the
    // converted part. Null on a copy made before it existed ("version unknown"). Upstream is source/library:name today and
    // takes "drawing <id>" beside it for a fork (#849) without changing shape; this stays the origin's version either way.
    public string? UpstreamVersion { get; set; }

    // The folder the drawing is filed in, or null at the top level (docs/mercator_drawing_folders_PRD.md D1). Always a folder
    // of the drawing's owner (D2). Drawings stored before folders have no such field: never select the top level with
    // `FolderId == null` in a query, which RavenDB does not match on an absent field.
    [Reference(typeof(Folder))]
    public string? FolderId { get; set; }

    /// <summary>The links the drawing holds to other drawings.</summary>
    // docs/mercator_pcb_PRD.md D22, §5.8 J2: stated by the editor with each content save (ApplyOpsRequest.Links), as the entity
    // count is, because the server never reads a record (D32). Not on the drawing's form (showedOn None): only the editor and the
    // project page read it.
    public List<DrawingLink> Links { get; set; } = [];

    /// <summary>The boards of a PCB design.</summary>
    // docs/mercator_multi_board_PRD.md D27: stated by the editor as the links are, for the project page. None in a design that no editor has stated yet. Not on
    // the drawing's form.
    public List<DrawingBoard> Boards { get; set; } = [];

    /// <summary>What joins the boards of a PCB design.</summary>
    public List<DrawingConnection> Connections { get; set; } = [];

    /// <summary>When the drawing's entities last changed; null before the first such save.</summary>
    // docs/mercator_pcb_PRD.md §5.8 (the settle rule): a link compares its copy with this time, not ModifiedAt. A save of head
    // records only (a link's own bookkeeping: the time it copied at, its digest) changes ModifiedAt and not this, so a drawing and a
    // design that link each other settle: each one's bookkeeping never makes the other look changed. Set by a save with a cell
    // operation, an upload and a restored snapshot. Not on the drawing's form (showedOn None).
    public DateTimeOffset? EntitiesModifiedAt { get; set; }
}

/// <summary>
/// A link a document holds (docs/mercator_pcb_PRD.md D22): the document that shows another one's content holds the link and updates
/// itself. A deleted source keeps its link, shown as no longer available.
/// </summary>
[ValueObject]
public partial class DrawingLink
{
    /// <summary>What the link is: <c>reference</c> (the source's content shown read-only) or <c>boardOutline</c> (a board's outline taken from it).</summary>
    public string Kind { get; set; } = "reference";

    /// <summary>The drawing the content comes from.</summary>
    [Reference(typeof(Drawing))]
    public string? SourceId { get; set; }

    /// <summary>The source's modified time the copy was taken at. A newer source means updates are waiting.</summary>
    public DateTimeOffset SourceModified { get; set; }

    /// <summary>Whether the link takes no updates.</summary>
    public bool Frozen { get; set; }

    /// <summary>The conflicts the link has, as the editor counted them.</summary>
    public int Conflicts { get; set; }

    /// <summary>The board the link is about, by its number in the design.</summary>
    // docs/mercator_multi_board_PRD.md D27: the source's that a reference shows, or the holder's that takes its edge from the source. Null between two drawings.
    public int? Board { get; set; }
}

/// <summary>A board of a PCB design as the project page shows it (docs/mercator_multi_board_PRD.md D27): stated by the editor, which alone reads the design.</summary>
[ValueObject]
public partial class DrawingBoard
{
    /// <summary>The board's number in the design.</summary>
    public int Board { get; set; }

    /// <summary>The board's name; empty for one that is numbered.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>The number of the implementation the board belongs to.</summary>
    public int Implementation { get; set; }

    /// <summary>The implementation's name; empty for one that is numbered.</summary>
    public string ImplementationName { get; set; } = string.Empty;

    /// <summary>The width of the outline in millimetres; 0 without one.</summary>
    public double Width { get; set; }

    /// <summary>The height of the outline in millimetres; 0 without one.</summary>
    public double Height { get; set; }

    /// <summary>How many parts stand on the board.</summary>
    public int Parts { get; set; }

    /// <summary>How many parts of the board still wait for a place.</summary>
    public int Unplaced { get; set; }

    /// <summary>Whether the board takes no changes of the schematic.</summary>
    public bool Frozen { get; set; }

    /// <summary>How many changes of the schematic wait while the board is frozen.</summary>
    public int Waiting { get; set; }
}

/// <summary>What joins boards of a PCB design (docs/mercator_multi_board_PRD.md D9, D27), as the editor states it.</summary>
[ValueObject]
public partial class DrawingConnection
{
    /// <summary>The connection's number in the design.</summary>
    public int Connection { get; set; }

    /// <summary>The connection's name; empty for one named by its boards.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Whether a cable joins the boards. Otherwise they are plugged into each other.</summary>
    public bool Cable { get; set; }

    /// <summary>How many pins the connection has.</summary>
    public int Pins { get; set; }

    /// <summary>How many pins carry a signal.</summary>
    public int Signals { get; set; }

    /// <summary>The boards the connection joins, by their numbers.</summary>
    public List<int> Boards { get; set; } = [];
}

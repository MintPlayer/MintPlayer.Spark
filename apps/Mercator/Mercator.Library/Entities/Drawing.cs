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

    /// <summary>The number of entities.</summary>
    // As the editor counts them, for the list: the server cannot tell an entity's record from another's, so the 1M quota
    // (D29) counts the content's records (DrawingContent.RecordCount, D32).
    public long EntityCount { get; set; }

    /// <summary>The stored size of the tables and entities in bytes, against the storage quota (D29).</summary>
    public long ContentBytes { get; set; }
}

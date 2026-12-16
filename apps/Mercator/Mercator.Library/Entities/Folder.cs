using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// A folder of a user's drawing library (docs/mercator_drawing_folders_PRD.md D1). It holds drawings and other folders.
/// </summary>
/// <remarks>
/// The owner is <see cref="IAuditCreated.CreatedBy"/>, which History stamps, as for a drawing (D2): only the owner sees
/// and changes a folder, and only the owner's drawings and folders are filed into it. A name is unique among the folder's
/// sibling folders, ignoring case (D3). A user has at most 200 (D4).
/// </remarks>
public partial class Folder : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;

    // The folder it sits in, or null at the top level. A Spark save never changes it: a move is the move endpoint's, which
    // refuses a move into the folder itself or below it (D5).
    [Reference(typeof(Folder))]
    public string? ParentId { get; set; }

    /// <summary>Whether the folder holds drawings or PCB designs and parts.</summary>
    // docs/mercator_pcb_PRD.md D1: the PCB has its own tree. Set when the folder is made, from its parent's, and never
    // changed. A folder stored before scopes has no such field and reads as Drawings: never select the drawings' folders with
    // `Scope == Drawings` in a query, which RavenDB does not match on an absent field.
    [LookupReference(typeof(LookupReferences.MercatorFolderScope))]
    public LookupReferences.EMercatorFolderScope Scope { get; set; }
}

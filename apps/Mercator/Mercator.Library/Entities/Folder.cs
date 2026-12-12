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
}

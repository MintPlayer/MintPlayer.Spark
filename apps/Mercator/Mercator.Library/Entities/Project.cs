using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// A job's documents grouped, the .sln of Mercator (docs/mercator_pcb_PRD.md D21): a name, a description and the documents it
/// lists, of any kind. A document may belong to several projects, and a project's deletion deletes none of them.
/// </summary>
/// <remarks>
/// The owner is <see cref="IAuditCreated.CreatedBy"/>, which History stamps, as for a drawing: only the owner sees and changes a
/// project, and an administrator reads every one. Every member is the owner's own document (ProjectService.CheckMembersAsync).
/// The page that shows it, with the links between its members, is <c>/projects/:id</c> (J3).
/// </remarks>
public partial class Project : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }

    /// <summary>The documents of the project, each named by one reference. A deleted document leaves its row.</summary>
    public List<ProjectMember> Members { get; set; } = [];

    /// <summary>Where the enclosures and the loose boards stand in the project's 3D view.</summary>
    // docs/mercator_multi_board_PRD.md D36: set by dragging them there, through its own endpoint and never by a save of the project.
    public List<ProjectPlace> Places { get; set; } = [];
}

/// <summary>Where one thing stands in a project's 3D view (docs/mercator_multi_board_PRD.md D36): an enclosure, or boards that stand in none.</summary>
[ValueObject]
public partial class ProjectPlace
{
    /// <summary>What stands there: the key of the enclosure's drawing, or the design's key with a board's number.</summary>
    public string Unit { get; set; } = string.Empty;

    /// <summary>The left side of what stands there, in millimetres.</summary>
    public double X { get; set; }

    /// <summary>The front side of what stands there, in millimetres.</summary>
    public double Y { get; set; }
}

/// <summary>
/// One document of a project (D21): a drawing of any kind (a drawing, a style drawing, a PCB design, a symbol, a footprint), a PCB
/// component or a code library. A row names exactly one, through the reference of its kind.
/// </summary>
[ValueObject]
public partial class ProjectMember
{
    /// <summary>The drawing, when the member is one: a drawing, a style drawing, a PCB design, a symbol or a footprint.</summary>
    [Reference(typeof(Drawing))]
    public string? Drawing { get; set; }

    /// <summary>The PCB component, when the member is one.</summary>
    [Reference(typeof(PcbComponent))]
    public string? Component { get; set; }

    /// <summary>The code library, when the member is one.</summary>
    [Reference(typeof(CodeLibrary))]
    public string? CodeLibrary { get; set; }
}

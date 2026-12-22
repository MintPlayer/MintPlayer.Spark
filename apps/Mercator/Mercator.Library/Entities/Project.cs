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

    /// <summary>Where the enclosures, the loose boards and the drawings without coordinates stand in the project's 3D view.</summary>
    // docs/mercator_multi_board_PRD.md D36: set by moving them there, through its own endpoint and never by a save of the project.
    public List<ProjectPlace> Places { get; set; } = [];

    /// <summary>The point of the ground that lies at 0 in the project's 3D view; null until a drawing with coordinates was shown there.</summary>
    // docs/mercator_3d_views_PRD.md D27: set by the page that shows the first one, through its own endpoint and never by a save of the project.
    public ProjectOrigin? Origin { get; set; }
}

/// <summary>
/// The point that lies at 0 in a project's 3D view (docs/mercator_3d_views_PRD.md D27). A drawing with coordinates in the same system stands at its own
/// coordinates from there, so what has no coordinates, such as an enclosure, stands near it.
/// </summary>
[ValueObject]
public partial class ProjectOrigin
{
    /// <summary>The coordinate system, as an EPSG code.</summary>
    public string Crs { get; set; } = string.Empty;

    /// <summary>In that system, in metres.</summary>
    public double X { get; set; }

    /// <summary>In that system, in metres.</summary>
    public double Y { get; set; }

    /// <summary>The height that lies at 0, in metres.</summary>
    public double Z { get; set; }
}

/// <summary>
/// Where one thing stands in a project's 3D view (docs/mercator_multi_board_PRD.md D36): an enclosure, boards that stand in none, or a drawing that has no
/// coordinates to stand at.
/// </summary>
[ValueObject]
public partial class ProjectPlace
{
    /// <summary>What stands there: the key of a drawing, or a design's key with a board's number.</summary>
    public string Unit { get; set; } = string.Empty;

    /// <summary>The left side of what stands there, in millimetres.</summary>
    public double X { get; set; }

    /// <summary>The front side of what stands there, in millimetres.</summary>
    public double Y { get; set; }

    /// <summary>How high its own height 0 stands, in millimetres.</summary>
    public double Z { get; set; }

    /// <summary>How far it is turned about its left front corner, in degrees, counter-clockwise seen from above.</summary>
    public double Turn { get; set; }
}

/// <summary>
/// One document of a project (D21): a drawing of any kind (a drawing, a style drawing, a PCB design, a symbol, a footprint), a PCB
/// component, a code library or a point cloud. A row names exactly one, through the reference of its kind.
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

    /// <summary>The point cloud, when the member is one.</summary>
    [Reference(typeof(PointCloud))]
    public string? PointCloud { get; set; }
}

using Mercator.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// Who makes a circuit board, and what they can make (docs/mercator_pcb_quality_PRD.md Q-D21g): a fab, or the user at home. A
/// board names its maker and keeps a copy of the numbers, so a change here never changes a finished board.
/// </summary>
/// <remarks>
/// The shared ones are everyone's to read, and an administrator's to change. A user's own are theirs
/// (<see cref="IAuditCreated.CreatedBy"/>, which History stamps). Every length is in millimetres. The summaries below are the
/// attributes' descriptions in the UI.
/// </remarks>
public partial class PcbMaker : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>The page with the maker's numbers.</summary>
    public string? Website { get; set; }

    /// <summary>Whether every user can choose this maker.</summary>
    public bool Shared { get; set; }

    /// <summary>The day these numbers were last compared with the maker's own.</summary>
    public DateOnly? CheckedOn { get; set; }

    /// <summary>The smallest gap between two pieces of copper, in mm.</summary>
    public double MinClearance { get; set; } = 0.15;

    /// <summary>The narrowest track, in mm.</summary>
    public double MinTrackWidth { get; set; } = 0.15;

    /// <summary>The smallest hole for a component, in mm.</summary>
    public double MinDrill { get; set; } = 0.3;

    /// <summary>The narrowest ring of copper round a component's hole, in mm.</summary>
    public double MinAnnularRing { get; set; } = 0.2;

    /// <summary>The smallest hole of a via, in mm.</summary>
    public double MinViaDrill { get; set; } = 0.3;

    /// <summary>The narrowest ring of copper round a via's hole, in mm.</summary>
    public double MinViaAnnularRing { get; set; } = 0.15;

    /// <summary>The smallest gap between two holes, in mm.</summary>
    public double MinHoleToHole { get; set; } = 0.5;

    /// <summary>The smallest gap between copper and the edge of the board, in mm.</summary>
    public double CopperToEdge { get; set; } = 0.3;

    /// <summary>The smallest gap between copper and a hole without plating, in mm.</summary>
    public double CopperToHole { get; set; } = 0.2;

    /// <summary>The smallest gap between the silkscreen and a pad, in mm.</summary>
    public double SilkToPad { get; set; } = 0.15;

    /// <summary>The narrowest line of the silkscreen, in mm.</summary>
    public double MinSilkWidth { get; set; } = 0.15;

    /// <summary>Whether the maker can plate the hole of a component, so that its copper on both sides is joined.</summary>
    public bool PlatesHoles { get; set; }

    /// <summary>Whether a via can be under a part. Not when solder stands out from it, as on a piece of wire.</summary>
    /// <remarks>A maker stored before this was asked can: every fab can (docs/mercator_pcb_capabilities_PRD.md C-D10).</remarks>
    public bool ViasUnderParts { get; set; } = true;

    /// <summary>The only holes the maker has for a via, in mm, such as the sizes of their rivets: 0.7 0.9 1.1. Empty: any hole.</summary>
    /// <remarks>Numbers with a space or a semicolon between them; stored with a point and a space.</remarks>
    public string? ViaDrills { get; set; }

    /// <summary>The thickest board, in mm. Empty: any.</summary>
    public double? MaxBoardThickness { get; set; }

    /// <summary>The most layers of copper. Empty: any.</summary>
    public int? MaxCopperLayers { get; set; }

    /// <summary>The gap a new board starts with, in mm.</summary>
    public double StartClearance { get; set; } = 0.2;

    /// <summary>The track width a new board starts with, in mm.</summary>
    public double StartTrackWidth { get; set; } = 0.25;

    /// <summary>The width of a via's copper on a new board, in mm.</summary>
    public double StartViaDiameter { get; set; } = 0.7;

    /// <summary>The hole of a via on a new board, in mm.</summary>
    public double StartViaDrill { get; set; } = 0.3;

    /// <summary>Whose names the files for the maker get.</summary>
    [LookupReference(typeof(MercatorFabFiles))]
    public EMercatorFabFiles FileNames { get; set; }

    /// <summary>How the maker reads the turn of a part on the bottom, in the file for placing the parts.</summary>
    [LookupReference(typeof(MercatorBottomParts))]
    public EMercatorBottomParts BottomParts { get; set; }

    /// <summary>What else to know about this maker.</summary>
    public string? Notes { get; set; }
}

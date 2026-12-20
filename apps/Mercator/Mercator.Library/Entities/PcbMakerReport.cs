using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// A maker of circuit boards that is missing, or whose numbers are out of date (docs/mercator_pcb_quality_PRD.md Q-D21h): what a
/// user tells the administrators, who keep the shared makers.
/// </summary>
/// <remarks>
/// A user reads and deletes their own reports, an administrator reads and deletes every one. Nobody changes one: the user
/// deletes it and sends another. The summaries below are the attributes' descriptions in the UI.
/// </remarks>
public partial class PcbMakerReport : IAuditable
{
    public string? Id { get; set; }

    /// <summary>The name of the maker.</summary>
    public string MakerName { get; set; } = string.Empty;

    /// <summary>The page with the maker's numbers.</summary>
    public string? Website { get; set; }

    /// <summary>A maker of your own with the right numbers. An administrator can make it everyone's.</summary>
    [Reference(typeof(PcbMaker), "My_PcbMakers")]
    public string? Maker { get; set; }

    /// <summary>What is missing or wrong.</summary>
    public string? Remark { get; set; }
}

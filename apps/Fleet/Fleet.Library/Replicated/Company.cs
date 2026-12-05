using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Replication.Abstractions;

namespace Fleet.Replicated;

/// <summary>
/// A copy of Companies from the HR module. Its properties are the projection: each one holds the HR property of the
/// same name.
/// </summary>
[Replicated(SourceModule = "HR", SourceCollection = "Companies")]
public partial class Company
{
    /// <summary>Identifier of the company, replicated from HR; it matches the HR document id.</summary>
    public Id<Company> Id { get; set; }
    /// <summary>Legal or trading name of the company, replicated read-only from HR.</summary>
    public string Name { get; set; } = string.Empty;
    /// <summary>Public website address of the company, replicated read-only from HR.</summary>
    public string? Website { get; set; }
    /// <summary>Number of employees the company has, as maintained in HR.</summary>
    public int EmployeeCount { get; set; }
}

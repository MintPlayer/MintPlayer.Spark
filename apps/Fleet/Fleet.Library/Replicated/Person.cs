using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Replication.Abstractions;

namespace Fleet.Replicated;

/// <summary>
/// A copy of People from the HR module. Its properties are the projection: each one holds the HR property of the same
/// name.
/// </summary>
[Replicated(SourceModule = "HR", SourceCollection = "People")]
public partial class Person
{
    /// <summary>Identifier of the person, replicated from HR; it matches the HR document id.</summary>
    public Id<Person> Id { get; set; }
    /// <summary>Given name of the person, replicated read-only from HR.</summary>
    public string FirstName { get; set; } = string.Empty;
    /// <summary>Family name of the person, replicated read-only from HR.</summary>
    public string LastName { get; set; } = string.Empty;
    /// <summary>Work e-mail address of the person, replicated read-only from HR.</summary>
    public string? Email { get; set; }
}

using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Replication.Abstractions;

namespace Readings.Replicated;

/// <summary>
/// A copy of the SQL demo's authors (<c>apps/SqlDemo</c>), kept by replication (#756 D11). Its properties are the
/// projection: each one holds SqlDemo's property of the same name. An edit here goes back to SqlDemo, which decides.
/// </summary>
[Replicated(SourceModule = "SqlDemo", SourceCollection = "Authors")]
public partial class Author
{
    /// <summary>Identifier of the author, the same as in the SQL demo.</summary>
    public Id<Author> Id { get; set; }

    /// <summary>The author's name as printed on the cover, e.g. <c>Ursula K. Le Guin</c>. Copied from the SQL demo.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>The country the author is from. Copied from the SQL demo, which takes a change made here.</summary>
    public string? Country { get; set; }
}

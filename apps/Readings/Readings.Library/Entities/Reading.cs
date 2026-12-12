using MintPlayer.Spark.Abstractions;
using Readings.Replicated;

namespace Readings.Entities;

/// <summary>A reading: an evening where an author reads from their work. Readings owns these; the authors are a copy.</summary>
public partial class Reading
{
    /// <summary>Unique identifier of the reading, assigned automatically on creation.</summary>
    public Id<Reading> Id { get; set; }

    /// <summary>What is read, e.g. <c>The Left Hand of Darkness, chapter 1</c>.</summary>
    public string Title { get; set; } = string.Empty;

    /// <summary>The day of the reading.</summary>
    public DateOnly Date { get; set; }

    /// <summary>Where the reading takes place, e.g. <c>the city library</c>.</summary>
    public string? Venue { get; set; }

    /// <summary>The author who reads: one of the authors copied from the SQL demo.</summary>
    [Reference(typeof(Author))]
    public Id<Author>? Author { get; set; }
}

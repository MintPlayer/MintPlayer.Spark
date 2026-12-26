using System.Text.Json.Serialization;

namespace MintPlayer.Spark.EditorHosting;

/// <summary>
/// Who holds a lease or asks for one: the tab, by the name its browser gave it, and the server's id of the signed-in user. Both count: a tab name is
/// chosen by the browser and told to everyone, so on its own it proves nothing. An application whose documents have one user only may leave
/// <see cref="UserId"/> null. A tab without a name never holds anything.
/// </summary>
public sealed record EditorHolder(string? Tab, string? UserId);

/// <summary>A part that another tab holds, or that is kept for one, and until when.</summary>
/// <param name="Name">The holder's display name, when the application gives one. Left out of the JSON otherwise.</param>
public sealed record EditorPartElsewhere(
    string Part,
    DateTimeOffset Expires,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Name = null);

/// <summary>
/// What a holder has of the parts it asked for and what others hold, until when its own last, and the parts it did not hold before
/// (<see cref="Gained"/>).
/// </summary>
public sealed record EditorLeaseState(
    IReadOnlyList<string> Held,
    IReadOnlyList<EditorPartElsewhere> Elsewhere,
    DateTimeOffset Expires,
    IReadOnlyList<string> Gained);

/// <summary>How <see cref="EditorLeases{TTab}"/> behaves.</summary>
public sealed class EditorLeaseOptions
{
    /// <summary>A lease ends this long after its last renewal.</summary>
    public TimeSpan Duration { get; init; } = TimeSpan.FromMinutes(2);

    /// <summary>The name of the part that is the whole document: it and any other part exclude each other.</summary>
    public string Whole { get; init; } = "";

    /// <summary>
    /// How long a part that was released for somebody is kept for them, so that nobody else takes it in between. Zero: it is free at once.
    /// </summary>
    public TimeSpan Reservation { get; init; } = TimeSpan.Zero;

    /// <summary>The most deleted parts that are remembered per document: without them a tab gets a lease that nobody needs.</summary>
    public int MaxGone { get; init; } = 4096;
}

namespace Mercator.Entities;

/// <summary>
/// What a user keeps across drawings (docs/mercator_PRD.md D11, §5.42): one document per user. A document with nothing
/// set does not exist, so every default below is also what an absent document means.
/// </summary>
/// <remarks>
/// Outside Spark's model, like <see cref="DrawingContent"/>: only <see cref="Services.MercatorUserSettingsService"/>
/// reads and writes it, and an account's deletion takes it away.
/// </remarks>
public class MercatorUserSettings
{
    public string? Id { get; set; }

    /// <summary>
    /// The LINK mode a drawing takes when it stores none of its own (D11): linked linework, a vertex snapped to another
    /// shares its node. True when the user never chose.
    /// </summary>
    public bool LinkedByDefault { get; set; } = true;

    /// <summary>The document's id for a user.</summary>
    public static string IdOf(string userId) => $"MercatorUserSettings/{userId}";
}

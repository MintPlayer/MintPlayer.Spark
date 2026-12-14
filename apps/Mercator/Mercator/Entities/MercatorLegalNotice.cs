namespace Mercator.Entities;

/// <summary>
/// Which version of the terms and the privacy policy an account was told about (docs/mercator_leftovers_PRD.md D31): one
/// document per account and version, under a fixed id, so the bell announces a version once however many tabs and sign-ins ask.
/// </summary>
/// <remarks>
/// Outside Spark's model, like <see cref="MercatorUserSettings"/>: only <see cref="Services.MercatorLegalNoticeService"/> reads and
/// writes it, and an account's deletion takes it away.
/// </remarks>
public class MercatorLegalNotice
{
    public string? Id { get; set; }

    public string UserId { get; set; } = string.Empty;

    /// <summary>The version of the legal texts this document is about.</summary>
    public string Version { get; set; } = string.Empty;

    /// <summary>
    /// Whether the bell was told. False when the account was made under this version, so it accepted the texts at sign-up and
    /// there is nothing to announce.
    /// </summary>
    public bool Announced { get; set; }

    public DateTimeOffset At { get; set; }

    /// <summary>The prefix of every document of an account.</summary>
    public static string PrefixOf(string userId) => $"MercatorLegalNotices/{userId}/";

    /// <summary>The document's id for an account and a version.</summary>
    public static string IdOf(string userId, string version) => PrefixOf(userId) + version;
}

namespace Mercator.Entities;

/// <summary>
/// One of an account's own fonts or pen tables (annotation PRD D2, D15): a TrueType or OpenType font, an SHX font, a CTB or an
/// STB. <c>MercatorUserAssets/{user id}/{key}</c>, with the bytes as the object <see cref="ContentFile"/>. The id holds the
/// owner, so a request can only name its own: nobody else can read, list or delete it. It counts in the account's storage and
/// goes with the account.
/// </summary>
/// <remarks>Outside Spark's model, like <see cref="DrawingFile"/>.</remarks>
public class MercatorUserAsset
{
    public const string ContentFile = "content";

    public const string KindFont = "font";
    public const string KindShx = "shx";
    public const string KindCtb = "ctb";
    public const string KindStb = "stb";

    public string? Id { get; set; }

    public string OwnerId { get; set; } = string.Empty;

    /// <summary>The name the user's browser gave it, cleaned of any path.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary><see cref="KindFont"/>, <see cref="KindShx"/>, <see cref="KindCtb"/> or <see cref="KindStb"/>, from the bytes.</summary>
    public string Kind { get; set; } = KindFont;

    public long Bytes { get; set; }

    public string Sha256 { get; set; } = string.Empty;

    public DateTimeOffset CreatedAt { get; set; }

    public static string PrefixOf(string userId) => $"MercatorUserAssets/{userId}/";

    public static string IdOf(string userId, string key) => PrefixOf(userId) + key;
}

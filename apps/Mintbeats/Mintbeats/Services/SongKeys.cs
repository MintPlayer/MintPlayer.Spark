using System.Text.RegularExpressions;

namespace Mintbeats.Services;

/// <summary>A song's document id is <c>songs/{key}</c>; the URLs of the editor's API carry the key.</summary>
public static partial class SongKeys
{
    private const string Prefix = "songs/";

    public static bool IsKey(string? key) => key is not null && KeyPattern().IsMatch(key);

    public static string IdOf(string key) => Prefix + key.ToLowerInvariant();

    public static string KeyOf(string songId)
        => songId.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase) ? songId[Prefix.Length..].ToLowerInvariant() : songId.ToLowerInvariant();

    /// <summary>What comes after the collection in an id with two parts.</summary>
    public static string LastPart(string id) => id[(id.IndexOf('/') + 1)..];

    public static string NewId() => Prefix + Guid.NewGuid().ToString("D");

    [GeneratedRegex("^[A-Za-z0-9-]{1,64}$")]
    private static partial Regex KeyPattern();
}
